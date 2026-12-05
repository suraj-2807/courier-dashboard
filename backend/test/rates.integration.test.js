import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mock, test } from 'node:test'
import express from 'express'

let setting
const upstreamRequests = []

mock.module('../src/config/db.js', {
  namedExports: {
    execute: async () => ({}),
    query: async sql => {
      if (sql.includes('system_settings')) return setting === undefined ? [] : [{ setting_value: setting }]
      if (sql.includes('vendor_api_configs')) return [{ id: 1, name: 'Pacific', vendor_code: 'pacific' }]
      if (sql.includes('rate_profit_rules')) {
        return [{
          id: 7, rule_type: 'weight', vendor_code: 'pacific', is_active: 1,
          min_weight: 2.5, max_weight: 3, margin_type: 'percentage', margin_value: 10
        }, {
          id: 8, rule_type: 'country', vendor_code: 'pacific', is_active: 1, country: 'Kenya',
          min_weight: 0, max_weight: 2, margin_type: 'fixed_amount', margin_value: 25
        }]
      }
      throw new Error('Unexpected database query')
    }
  }
})

const upstream = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const params = Object.fromEntries(url.searchParams)
  upstreamRequests.push({ path: url.pathname, params, authenticated: req.headers['x-api-key'] === 'rates-test-key' })
  res.setHeader('Content-Type', 'application/json')
  if (url.pathname === '/api/services.php') {
    return res.end(JSON.stringify({ ok: true, services: [{ service_code: 'PXC-SELF' }] }))
  }

  if (params.country === 'Malaysia' && params.postcode === '88000' && params.destination === 'Malaysia(SKYNET)') {
    res.statusCode = 422
    return res.end(JSON.stringify({
      ok: false, error: 'Postcode 88000 requires an East Malaysia rate option.',
      error_code: 'MALAYSIA_POSTCODE_MISMATCH'
    }))
  }

  const choices = ['BEROWRA [2081]', 'COWAN [2081]']
  if (params.postcode === '2081' && !params.town_city) {
    res.statusCode = 422
    return res.end(JSON.stringify({
      success: false, ok: false, error: 'Choose a Town/City for postcode 2081.',
      error_code: 'TOWN_CITY_REQUIRED', town_city_options: choices, postcode: '2081'
    }))
  }

  const base = { success: true, ok: true, vendor: 'Pacific', country: params.country, service: params.service_code }
  let tariff = { final_rate: 1255, chargeable_weight: 1, zone: 'ZONE 1', remote_status: 'NO' }
  if (params.town_city === 'COWAN [2081]') {
    tariff = { final_rate: 3737.5, chargeable_weight: 2.5, zone: 'ZONE 3', town_city: 'COWAN' }
  } else if (params.postcode === '0175') {
    const remote = params.town_city === 'Abbey Caves [0175]'
    tariff = { final_rate: 1305, chargeable_weight: 1, zone: 'ZONE 3', remote_status: remote ? 'YES' : 'NO', is_remote: remote }
  } else if (params.service_code === 'PXC-SELF-DDP') {
    tariff = { final_rate: 1900, chargeable_weight: 1, zone: 'ZONE 2', duty_paid: 'Yes' }
  } else if (params.service_code === 'PXC-SIN') {
    tariff = { final_rate: 2025, chargeable_weight: 1 }
  }
  if (params.service_code === 'INVALID-RESPONSE') tariff = { final_rate: 'unavailable' }
  res.end(JSON.stringify({ ...base, ...tariff, postcode: params.postcode }))
})

upstream.listen(0, '127.0.0.1')
await once(upstream, 'listening')
process.env.NODE_ENV = 'test'
process.env.RATES_API_BASE_URL = `http://127.0.0.1:${upstream.address().port}`
process.env.RATES_API_KEY = 'rates-test-key'

const {
  calculateVendorRate, getServices, getVendors, getCountries, getSheets, getDestinations,
  getVendorSheetInfo, resolveZone, queryRates, updateRate, sandboxProxy
} = await import('../src/modules/rates/rates.controller.js')
const app = express()
app.use(express.json())
app.post('/api/rates/calculate', calculateVendorRate)
app.get('/api/rates/calculate', calculateVendorRate)
app.post('/api/customer/calculate-rate', calculateVendorRate)
app.get('/api/rates/services', getServices)
app.get('/api/rates/countries', getCountries)
app.get('/api/rates/sheets', getSheets)
app.get('/api/rates/destinations', getDestinations)
app.get('/api/rates/sheet-info', getVendorSheetInfo)
app.get('/api/rates/zones', resolveZone)
app.get('/api/rates/query', queryRates)
app.patch('/api/rates/records', updateRate)
app.post('/api/rates/proxy', sandboxProxy)
app.get('/api/rates/vendors', getVendors)
const port = app.listen(0, '127.0.0.1')
await once(port, 'listening')
test.after(() => {
  port.close()
  upstream.close()
})

const endpoint = `http://127.0.0.1:${port.address().port}`
const post = (path, body, method = 'POST') => fetch(endpoint + path, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
})
const calculate = body => post('/api/rates/calculate', {
  vendor: 'pacific', service_code: 'PXC-SELF', country: 'Australia', weight_kg: 1, ...body
})

test('disabled and missing settings block every live route before upstream and leave portal vendors available', async () => {
  for (const value of [undefined, 'false']) {
    setting = value
    const previousCalls = upstreamRequests.length
    const results = await Promise.all([
      calculate({}),
      post('/api/customer/calculate-rate', { country: 'Australia', weight: 1 }),
      post('/api/rates/proxy', { url: '/api/rates.php' }),
      post('/api/rates/records', { id: 1 }, 'PATCH'),
      ...['calculate', 'services', 'countries', 'sheets', 'destinations', 'sheet-info', 'zones', 'query'].map(path =>
        fetch(`${endpoint}/api/rates/${path}`))
    ])
    for (const res of results) {
      assert.equal(res.status, 403)
      assert.equal((await res.json()).error_code, 'LIVE_RATES_DISABLED')
    }
    const vendors = await (await fetch(endpoint + '/api/rates/vendors')).json()
    assert.equal(vendors.live_rates_enabled, false)
    assert.equal(vendors.vendors[0].is_api_driven, false)
    assert.equal(upstreamRequests.length, previousCalls)
  }
})

test('enabled quotes preserve leading zeros, state, DDP, locality and remote-area status', async () => {
  setting = 'true'
  const cases = [
    [{ country: 'New Zealand', postcode: '0632', town_city: 'ALBANY [0632]' }, 1255, 'ZONE 1', 'NO'],
    [{ country: 'New Zealand', postcode: '0175', town_city: 'Abbey Caves [0175]' }, 1305, 'ZONE 3', 'YES'],
    [{ country: 'New Zealand', postcode: '0175', town_city: 'Parahaki [0175]' }, 1305, 'ZONE 3', 'NO'],
    [{ country: 'Canada', postcode: 'L0H 1A0', state: 'ON', service_code: 'PXC-SELF-DDP' }, 1900, 'ZONE 2', 'NONE', 'Yes'],
    [{ country: 'Australia', service_code: 'PXC-SIN' }, 2025, null, 'NONE'],
  ]

  for (const [input, cost, zone, remote, duty] of cases) {
    const response = await calculate(input)
    assert.equal(response.status, 200)
    const quote = await response.json()
    assert.equal(quote.base_vendor_cost, cost)
    assert.equal(quote.final_rate, cost)
    assert.equal(quote.zone, zone)
    assert.equal(quote.remote_status, remote)
    assert.equal(quote.is_remote, remote === 'YES')
    assert.equal(quote.duty_paid, duty ?? null)
    const outbound = upstreamRequests.at(-1)
    assert.equal(outbound.authenticated, true)
    assert.equal(outbound.params.postcode, input.postcode)
    assert.equal(outbound.params.state, input.state)
    assert.equal(outbound.params.town_city, input.town_city)
  }
})

test('returns locality options before quoting an ambiguous postcode and applies margin at the rounded slab', async () => {
  setting = 'true'
  const ambiguous = await calculate({ postcode: '2081', weight_kg: 2.3 })
  assert.equal(ambiguous.status, 422)
  const error = await ambiguous.json()
  assert.equal(error.error_code, 'TOWN_CITY_REQUIRED')
  assert.deepEqual(error.town_city_options, ['BEROWRA [2081]', 'COWAN [2081]'])
  assert.equal(error.final_rate, undefined)

  const quote = await (await calculate({ postcode: '2081', locality: 'COWAN [2081]', weight_kg: 2.3 })).json()
  assert.equal(quote.town_city, 'COWAN')
  assert.equal(quote.chargeable_weight, 2.5)
  assert.equal(quote.base_vendor_cost, 3737.5)
  assert.equal(quote.profit_margin_amount, 373.75)
  assert.equal(quote.final_rate, 4111.25)
})

test('Pacific variant metadata and quotes use the workbook country and preserve postcode, destination and service', async () => {
  setting = 'true'
  const destinations = [
    ['KE', 'Kenya', 'Kenya(Duty Paid)', 'PXC-SELF-DDP', '00100'],
    ['TZ', 'Tanzania', 'Tanzania(Dar es salaam)', 'PXC-SELF', '11101'],
    ['ZM', 'Zambia', 'ZAMBIA(OTHER)', 'PXC-SELF', '10101'],
    ['MY', 'Malaysia', 'East Malaysia (Zip Code 87000-99000)', 'PXC-SELF', '88000']
  ]

  for (const [iso, name, destination, service, postcode] of destinations) {
    const metadata = await fetch(endpoint + '/api/rates/services?' + new URLSearchParams({
      vendor: 'pacific', country: iso, postcode
    }))
    assert.equal(metadata.status, 200)
    assert.equal(upstreamRequests.at(-1).params.country, name)
    assert.equal(upstreamRequests.at(-1).params.postcode, postcode)

    const response = await calculate({ country: iso, destination, service_code: service, postcode })
    assert.equal(response.status, 200)
    const outbound = upstreamRequests.at(-1).params
    assert.equal(outbound.country, name)
    assert.equal(outbound.destination, destination)
    assert.equal(outbound.service_code, service)
    if (iso === 'KE') {
      const quote = await response.json()
      assert.equal(quote.duty_paid, 'Yes')
      assert.equal(quote.final_rate, 1925)
    }
  }

  const mismatch = await calculate({ country: 'MY', destination: 'Malaysia(SKYNET)', postcode: '88000' })
  assert.equal(mismatch.status, 422)
  assert.equal((await mismatch.json()).error_code, 'MALAYSIA_POSTCODE_MISMATCH')

  await fetch(endpoint + '/api/rates/services?vendor=other&country=MY')
  assert.equal(upstreamRequests.at(-1).params.country, 'MY')
})

test('rejects invalid weights, unavailable tariffs and sandbox requests outside the configured rates origin', async () => {
  setting = 'true'
  const count = upstreamRequests.length
  assert.equal((await calculate({ weight_kg: 'not a weight' })).status, 400)
  assert.equal((await post('/api/rates/proxy', { url: 'https://example.invalid/api/calculate.php' })).status, 400)
  assert.equal(upstreamRequests.length, count)
  assert.equal((await calculate({ service_code: 'INVALID-RESPONSE' })).status, 422)
})

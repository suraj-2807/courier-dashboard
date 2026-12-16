import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, mock, test } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'

const cases = [
  {
    vendor: 'pacific',
    endpoint: 'https://eship.pacificexp.net/api/v1/Tracking/Tracking',
    forwarding: { VendorAWBNo1: 'PXC-001', VendorAWBNo2: 'PXC-002' }
  },
  {
    vendor: 'pace',
    endpoint: 'https://cloud.pacegroupintl.com/api/v1/Tracking/Tracking',
    forwarding: { ForwardingNo: 'PACE-001', ForwardingNo1: 'PACE-002' }
  },
  {
    vendor: 'atlantic',
    endpoint: 'https://cloud.atlanticcourier.net/api/v1/Tracking/Tracking',
    forwarding: { VendorAwbNo1: 'ATL-001', VendorAwbNo2: 'ATL-002' }
  },
  {
    vendor: 'vayu',
    endpoint: 'https://admin.vayuexpress.uk/api/tracking_api/get_tracking_data',
    forwarding: { 'Forwarding No. 1': 'VAYU-001', 'Forwarding No. 2': 'VAYU-002' }
  },
  {
    vendor: 'trust_parcel',
    endpoint: 'https://admin.trustparcelservices.com/api/tracking_api/get_tracking_data',
    forwarding: { 'Forwarding No. 1': 'TP-001', 'Forwarding No. 2': 'TP-002' },
    customerCode: 'trust-usa-test',
    bookingTime: '01:00 PM'
  },
  {
    vendor: 'trust_parcel_uk',
    endpoint: 'https://admin.trustparcelservices.com/api/tracking_api/get_tracking_data',
    forwarding: { 'Forwarding No. 1': 'TPUK-001', 'Forwarding No. 2': 'TPUK-002' },
    customerCode: 'trust-uk-test',
    bookingTime: '02:00 PM'
  },
  {
    vendor: 'malex',
    endpoint: 'https://admin.malexexpress.online/api/tracking_api/get_tracking_data',
    forwarding: { 'Forwarding No. 1': 'MALEX-001', 'Forwarding No. 2': 'MALEX-002' },
    customerCode: 'malex-test',
    bookingTime: '01:00 PM'
  }
].map((entry, i) => ({ ...entry, id: i + 1, awb: entry.customerCode ? 'SHARED-TRUST-AWB' : `CARRIER-${i + 1}` }))

const paceAwb = cases[1].awb
const paceOrigin = {
  booked_at: Date.parse('2026-12-09T12:40:00Z') / 1000,
  dispatched_at: Date.parse('2026-12-09T12:41:00Z') / 1000,
  origin_city: 'Surat'
}
const carrierOnlyPaceAwb = 'PACE-CARRIER-ONLY'
const paceAwbWithoutDispatch = 'PACE-WITHOUT-DISPATCH'

const config = ({ id, vendor, endpoint, customerCode }) => ({
  id, name: vendor, vendor_code: vendor, tracking_api_url: endpoint,
  auth_credentials: { user_id: 'test-user', password: 'test-password', customer_code: customerCode || 'test-customer',
    ...(!customerCode && { company_id: '8' }) }
})

mock.module('../src/config/db.js', {
  namedExports: {
    query: async (sql, params = []) => {
      if (sql.includes("LOWER(vendor_code) = 'pace'")) return [config(cases[1])]
      if (sql.includes('FROM vendor_api_configs WHERE id = ?')) return [config(cases[Number(params[0]) - 1])]
      if (sql.includes('UNIX_TIMESTAMP')) {
        if (params[1] === paceAwb) return [paceOrigin]
        if (params[1] === paceAwbWithoutDispatch) return [{ ...paceOrigin, dispatched_at: null }]
        const trustAccount = cases.find(entry => entry.customerCode && entry.vendor === params[4])
        if (trustAccount) {
          const utcHour = trustAccount.vendor === 'trust_parcel_uk' ? '08' : '07'
          return [{ booked_at: Date.parse(`2026-12-13T${utcHour}:30:00Z`) / 1000, dispatched_at: null }]
        }
        return []
      }
      if (sql.includes('SELECT s.*') && sql.includes('vac_config_id')) {
        const entry = cases.find(candidate => candidate.awb === params[0] && (!params[5] || candidate.vendor === params[5]))
        return entry ? [{
          id: entry.id, vendor_config_id: entry.id, vendor_awb_number: entry.awb,
          tracking_number: `OUR-${entry.id}`, status: 'booked'
        }] : []
      }
      if (sql.includes('tracking_events') || sql.includes('UPDATE shipments')) return []
      throw new Error('Unexpected database query')
    }
  }
})

const trackingRoutes = (await import('../src/modules/tracking/tracking.routes.js')).default
const localFetch = globalThis.fetch
let upstreamCalls = 0
mock.method(globalThis, 'fetch', async (url, options) => {
  upstreamCalls += 1
  const target = new URL(url)
  const entry = cases.find(candidate => candidate.endpoint === target.origin + target.pathname &&
    (!candidate.customerCode || target.searchParams.get('customer_code') === candidate.customerCode))
  assert.ok(entry)
  if (entry.customerCode) {
    assert.equal(options.method, 'GET')
    assert.equal(target.searchParams.get('api_company_id'), entry.vendor === 'malex' ? '6' : '15')
    assert.equal(target.searchParams.get('tracking_no'), entry.awb)
    return Response.json(JSON.stringify([{ success: true, data: {
      tracking_no: entry.awb,
      docket_info: [['Status', 'Delivered'], ...Object.entries(entry.forwarding)],
      docket_events: [{ event_at: '2026-12-14T10:10:00', event_description: 'Delivered', event_location: 'New York' }]
    } }]))
  }
  if (entry.vendor === 'vayu') {
    assert.equal(target.searchParams.get('tracking_no'), entry.awb)
    return Response.json({ success: true, data: {
      tracking_no: entry.awb,
      docket_info: [['Status', 'In Transit'], ...Object.entries(entry.forwarding)],
      shipment: { tracking_no: entry.awb, vendor_awb_no: entry.awb }
    } })
  }

  const { AWBNo } = JSON.parse(options.body)
  let events = []
  if (entry.vendor === 'pace') {
    assert.ok([paceAwb, carrierOnlyPaceAwb, paceAwbWithoutDispatch].includes(AWBNo))
    events = [
      { Status: 'Shipment Booked', Location: 'SURAT', EventDate: '09/12/2026', EventTime: '06:11 PM' },
      { Status: 'Delivered', Location: 'BOLTON', EventDate: '10/12/2026', EventTime: '11:02 AM' }
    ]
  } else {
    assert.equal(AWBNo, entry.awb)
  }
  return Response.json({ Response: {
    ErrorCode: '0', ResponseCode: 'RT01',
    Tracking: [{ AWBNo, Status: 'In Transit', ...entry.forwarding }],
    Events: events
  } })
})

process.env.JWT_SECRET = 'booking-forwarding-integration-test'
const token = jwt.sign({ id: 5, role: 'operator' }, process.env.JWT_SECRET)
const app = express()
app.use('/tracking', trackingRoutes)
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => server.close())
const base = `http://127.0.0.1:${server.address().port}/tracking`

test('Pace booking details show recorded IST milestones alongside carrier events', async () => {
  const response = await localFetch(`${base}/live-details?awb=${paceAwb}&vendor_code=pace`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  assert.equal(response.status, 200)
  const { tracking } = await response.json()
  assert.equal(tracking.currentStage, 'delivered')
  assert.equal(tracking.currentStatus, 'Delivered')
  assert.deepEqual(tracking.events.map(({ status, date, time, location }) => [status, date, time, location]), [
    ['Delivered', '10/12/2026', '11:02 AM', 'BOLTON'],
    ['Shipment Manifested & Dispatched from Origin Hub', '09/12/2026', '06:11 PM', 'SURAT, INDIA (PRINCE EXPRESS HUB)'],
    ['Shipment Booked & Order Created', '09/12/2026', '06:10 PM', 'SURAT, INDIA (PRINCE EXPRESS)']
  ])
})

test('Pace tracking only adds milestones with locally recorded timestamps', async () => {
  for (const [awb, expected] of [
    [carrierOnlyPaceAwb, ['Shipment Booked', 'Delivered']],
    [paceAwbWithoutDispatch, ['Delivered', 'Shipment Booked & Order Created']]
  ]) {
    const response = await localFetch(`${base}/live?awb=${awb}&vendor_code=pace`)
    assert.equal(response.status, 200)
    const { tracking } = await response.json()
    assert.deepEqual(tracking.events.map(event => event.status), expected)
  }
})

test('only signed-in booking details receive both forwarding fields for each supported carrier', async () => {
  const callsBeforeUnauthenticatedRequest = upstreamCalls
  const unauth = await localFetch(base + '/live-details?awb=CARRIER-1&vendor_code=pacific')
  assert.equal(unauth.status, 401)
  assert.equal(upstreamCalls, callsBeforeUnauthenticatedRequest)

  for (const entry of cases) {
    const params = new URLSearchParams({ awb: entry.awb, vendor_code: entry.vendor })
    const bookingResponse = await localFetch(base + '/live-details?' + params, {
      headers: { Authorization: `Bearer ${token}` }
    })
    assert.equal(bookingResponse.status, 200, entry.vendor)
    const { tracking } = await bookingResponse.json()
    assert.deepEqual(tracking.shipmentInfo.forwardingNumbers,
      Object.values(entry.forwarding).map((number, i) => ({ slot: i + 1, number })), entry.vendor)
    assert.equal(tracking.shipmentInfo.awbNo, entry.awb)
    if (entry.customerCode) {
      assert.equal(tracking.vendorCode, entry.vendor)
      assert.equal(tracking.currentStage, 'delivered')
      assert.equal(tracking.events.find(event => event.status === 'Delivered')?.location, 'New York')
      assert.equal(tracking.events.find(event => event.status === 'Shipment Booked & Order Created')?.time, entry.bookingTime)
      assert.equal(tracking.apiLog.endpoint, entry.endpoint)
    }

    const publicResponse = await localFetch(base + '/live?' + params)
    assert.equal(publicResponse.status, 200)
    const displayed = (await publicResponse.json()).tracking.shipmentInfo
    assert.equal(Object.hasOwn(displayed, 'forwardingNumbers'), false)
    assert.equal(displayed.vendorAwbNo, tracking.shipmentInfo.vendorAwbNo)
  }
})

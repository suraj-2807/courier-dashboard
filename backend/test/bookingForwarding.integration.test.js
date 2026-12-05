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
  }
].map((entry, i) => ({ ...entry, id: i + 1, awb: `CARRIER-${i + 1}` }))

const config = ({ id, vendor, endpoint }) => ({
  id, name: vendor, vendor_code: vendor, tracking_api_url: endpoint,
  auth_credentials: { user_id: 'test-user', password: 'test-password', customer_code: 'test-customer', company_id: '8' }
})

mock.module('../src/config/db.js', {
  namedExports: {
    query: async (sql, params = []) => {
      if (sql.includes("LOWER(vendor_code) = 'pace'")) return [config(cases[1])]
      if (sql.includes('FROM vendor_api_configs WHERE id = ?')) return [config(cases[Number(params[0]) - 1])]
      if (sql.includes('SELECT s.*') && sql.includes('vac_config_id')) {
        const entry = cases.find(candidate => candidate.awb === params[0])
        return entry ? [{
          id: entry.id, vendor_config_id: entry.id, vendor_awb_number: entry.awb,
          tracking_number: `OUR-${entry.id}`, status: 'booked'
        }] : []
      }
      if (sql.includes('tracking_events') || sql.includes('UNIX_TIMESTAMP') || sql.includes('UPDATE shipments')) return []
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
  const entry = cases.find(candidate => candidate.endpoint === target.origin + target.pathname)
  assert.ok(entry)
  if (entry.vendor === 'vayu') {
    assert.equal(target.searchParams.get('tracking_no'), entry.awb)
    return Response.json({ success: true, data: {
      tracking_no: entry.awb,
      docket_info: [['Status', 'In Transit'], ...Object.entries(entry.forwarding)],
      shipment: { tracking_no: entry.awb, vendor_awb_no: entry.awb }
    } })
  }

  assert.equal(JSON.parse(options.body).AWBNo, entry.awb)
  return Response.json({ Response: {
    ErrorCode: '0', ResponseCode: 'RT01',
    Tracking: [{ AWBNo: entry.awb, Status: 'In Transit', ...entry.forwarding }],
    Events: []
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

test('only signed-in booking details receive both forwarding fields for each supported carrier', async () => {
  const unauth = await localFetch(base + '/live-details?awb=CARRIER-1&vendor_code=pacific')
  assert.equal(unauth.status, 401)
  assert.equal(upstreamCalls, 0)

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

    const publicResponse = await localFetch(base + '/live?' + params)
    assert.equal(publicResponse.status, 200)
    const displayed = (await publicResponse.json()).tracking.shipmentInfo
    assert.equal(Object.hasOwn(displayed, 'forwardingNumbers'), false)
    assert.equal(displayed.vendorAwbNo, tracking.shipmentInfo.vendorAwbNo)
  }
})

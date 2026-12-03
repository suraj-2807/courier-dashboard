import assert from 'node:assert/strict'
import { test } from 'node:test'
import mysql from 'mysql2/promise'
import { createAdapter } from './src/courierAdapters/adapterRegistry.js'
import { encrypt } from './src/utils/encryption.js'

const config = {
  id: 12,
  vendor_code: 'vayu',
  name: 'Vayu',
  auth_url: 'https://online.vayuexpress.uk/docket_api/get_token',
  shipment_api_url: 'https://online.vayuexpress.uk/docket_api/create_docket',
  tracking_api_url: 'https://admin.vayuexpress.uk/api/tracking_api/get_tracking_data',
  auth_credentials: encrypt(JSON.stringify({
    company_code: '8',
    customer_code: 'PE+123',
    username: 'account@example.test',
    password: 'example-password'
  })),
  response_tracking_path: 'data.tracking_number',
  response_success_path: 'success',
  response_success_value: 'true'
}

test('Vayu uses the Trackmate+ login, booking and label response', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, config.auth_url)
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), {
      company_id: 8,
      email: 'account@example.test',
      password: 'example-password'
    })
    return Response.json({ success: true, data: { token: 'example-token', customer_id: '12' } })
  })

  const adapter = createAdapter(config)
  const auth = await adapter.authenticate()
  const payload = adapter.buildPayload({
    tracking_number: 'PE123',
    service_code: 'UK EXPRESS',
    package_type: 'NONDOX',
    no_of_pieces: 1,
    weight: 1
  }, auth)
  assert.equal(adapter.getShipmentUrl(), config.shipment_api_url)
  assert.equal(adapter.buildHeaders(auth).Authorization, 'Bearer example-token')
  assert.equal(payload.customer_id, '12')
  assert.equal(payload.tracking_no, 'PE123')
  assert.equal(payload.api_service_code, 'UK EXPRESS')

  const booking = adapter.parseResponse({
    success: true,
    data: {
      tracking_number: 'VAYU123',
      label_url: 'https://online.vayuexpress.uk/example-label.pdf'
    }
  })
  assert.equal(booking.success, true)
  assert.equal(booking.awbNumber, 'VAYU123')
  assert.equal(booking.labelUrl, 'https://online.vayuexpress.uk/example-label.pdf')
})

test('Vayu tracking uses the primary AWB and preserves delivery and onward tracking', async t => {
  const shipment = {
    id: 21,
    tracking_number: 'PE123',
    vendor_awb_number: 'VAYU123',
    vendor_config_id: config.id,
    vendor_code: 'vayu',
    vendor_push_status: 'success',
    created_at: '2026-12-01T09:00:00+05:30',
    last_push_at: '2026-12-01T10:00:00+05:30',
    status: 'in_transit'
  }
  const writes = []
  const otherQueries = []
  t.mock.method(mysql, 'createPool', () => ({
    async execute(sql, params) {
      if (sql.includes('FROM shipments s')) return [[shipment]]
      if (sql.includes('FROM vendor_api_configs WHERE id')) return [[config]]
      if (sql.includes('ORDER BY created_at DESC')) otherQueries.push(sql)
      if (/UPDATE|INSERT/.test(sql)) writes.push({ sql, params })
      return [[]]
    }
  }))
  const { liveTrack } = await import('./src/modules/tracking/tracking.controller.js')
  const { resolveVendorDetails } = await import('./src/services/remoteAwbEntry.service.js')

  let vendorResponds = true
  const vendorFetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://admin.vayuexpress.uk/api/tracking_api/get_tracking_data?api_company_id=8&customer_code=PE%2B123&tracking_no=VAYU123')
    assert.equal(options.redirect, 'error')
    if (!vendorResponds) return Response.json([{ errors: true, tracking_no: 'Tracking not found' }])
    return Response.json([{
      tracking_no: 'VAYU123',
      forwarding_no: '02612345678901',
      docket_info: [['Status', 'Delivered'], ['Service Name', 'UK DPD BELOW 5 KG']],
      forwarding_carrier: 'DPD',
      docket_events: [
        { event_at: '2026-12-03 09:24:31', event_location: 'London', event_description: 'Delivered' }
      ]
    }])
  })

  const res = {
    status(code) { this.statusCode = code; return this },
    json(data) { this.body = data }
  }
  await liveTrack({ query: { awb: 'PE123' } }, res)
  const tracking = res.body.tracking
  assert.equal(tracking.currentStage, 'delivered')
  assert.equal(tracking.shipmentInfo.vendorAwbNo, '02612345678901')
  assert.equal(tracking.shipmentInfo.secondaryCarrier, 'DPD')
  assert.equal(tracking.events[0].status, 'Delivered')
  assert.equal(tracking.apiLog.endpoint, config.tracking_api_url)
  assert.equal(writes.find(write => write.sql.includes('INSERT INTO tracking_events')).params[3], '2026-12-03 09:24:31')
  assert.ok(writes.some(write => write.sql.includes('vendor_awb_number_2')))
  assert.equal(vendorFetch.mock.callCount(), 1)

  vendorResponds = false
  await liveTrack({ query: { awb: 'PE123' } }, res)
  assert.equal(res.body.tracking.vendorCode, 'prince')
  assert.equal(otherQueries.length, 0)
  assert.equal(vendorFetch.mock.callCount(), 2)

  assert.deepEqual(resolveVendorDetails('vayu', 'Vayu', 'UK EXPRESS', config.auth_credentials), {
    vendCode: 'VAYU',
    vendName: 'VAYU EXPRESS',
    service: 0,
    autotrack: 1,
    accode: 'PE+123',
    tuser: '',
    tpass: '',
    apikey: '8'
  })
})

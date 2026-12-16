import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAdapter } from '../src/courierAdapters/adapterRegistry.js'
import { accountTrackmateTrackingUrl } from '../src/courierAdapters/AccountTrackmateAdapter.js'

const config = {
  vendor_code: 'trust_parcel',
  auth_credentials: { username: 'carrier-test@example.invalid', password: 'test-password' },
  response_success_path: 'success',
  response_success_value: 'true',
  response_tracking_path: 'data.tracking_number'
}

test('Trust Parcel authenticates and maps the account, booking, AWB and label fields', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://portal.trustparcelservices.com/docket_api/get_token')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    assert.deepEqual(JSON.parse(options.body), {
      company_id: 15, email: config.auth_credentials.username, password: config.auth_credentials.password
    })
    return Response.json({ success: true, data: { token: 'test-token', customer_id: '178' } })
  })

  const adapter = createAdapter({ ...config, vendor_code: 'trust_parcel_uk' })
  const auth = await adapter.authenticate()
  assert.equal(adapter.getShipmentUrl(), 'https://portal.trustparcelservices.com/docket_api/create_docket')
  assert.equal(adapter.getHttpMethod(), 'POST')
  assert.equal(adapter.buildHeaders(auth).Authorization, 'Bearer test-token')

  const shipment = {
    tracking_number: 'OUR-TEST1', vendor_code: 'trust_parcel_uk', service_code: 'UK_EXP', product_code: 'TEST_PRODUCT',
    sender_gstin_type: 'GSTIN (Normal)', sender_gstin_no: 'TEST-ID', sender_country: 'INDIA', receiver_country: 'United Kingdom',
    sender_pincode: '395003', receiver_pincode: 'SW1A 1AA', weight: 2, length: 15, breadth: 10, height: 10
  }
  const payload = adapter.buildPayload(shipment, auth)
  assert.equal(payload.customer_id, 178)
  assert.equal(payload.tracking_no, shipment.tracking_number)
  assert.equal(payload.api_service_code, shipment.service_code)
  assert.equal(payload.product_code, shipment.product_code)
  assert.equal(payload.consignee_country, 'GB')
  assert.equal(payload.consignee_zip_code, 'SW1A 1AA')
  assert.equal(payload.shipper_gstin_no, 'TEST-ID')
  assert.deepEqual(payload.kyc_details, [])
  assert.equal(payload.api_vendor_code, undefined)
  assert.throws(() => adapter.buildPayload({ ...shipment, service_code: '' }, auth), /service code/)

  const labelUrl = 'https://portal.trustparcelservices.com/sample-label.pdf'
  const booked = adapter.parseResponse({ success: true, data: { tracking_no: 'TP-123', forwarding_no: 'FWD123', label_url: labelUrl } })
  assert.equal(booked.success, true)
  assert.equal(booked.awbNumber, 'TP-123')
  assert.equal(booked.forwardingNumber, 'FWD123')
  assert.equal(booked.labelUrl, labelUrl)
  assert.equal(adapter.parseResponse({ success: 'false', message: 'Invalid service' }).success, false)
  assert.equal(adapter.parseResponse({ success: true, data: { forwarding_no: 'FWD123' } }).success, false)
})

test('Trust Parcel rejects missing credentials or unofficial endpoints before sending requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected carrier request'))
  await assert.rejects(createAdapter({ ...config, auth_credentials: {} }).authenticate(), /account email and password/)
  await assert.rejects(createAdapter({ ...config, auth_url: 'https://unrelated.example/docket_api/get_token' }).authenticate(), /official HTTPS/)
  assert.equal(fetch.mock.callCount(), 0)
  assert.throws(() => accountTrackmateTrackingUrl('TP-123', config, {}), /customer code/)
  assert.throws(() => accountTrackmateTrackingUrl('TP-123', {
    ...config, tracking_api_url: 'http://admin.trustparcelservices.com/api/tracking_api/get_tracking_data'
  }, { customer_code: 'TEST' }), /official HTTPS/)
})

test('Malex uses company 6 and its own endpoints for authentication, booking and tracking', async t => {
  const malex = { ...config, vendor_code: 'malex' }
  const adapter = createAdapter(malex)
  const authMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://online.malexexpress.online/docket_api/get_token')
    assert.equal(options.redirect, 'error')
    assert.equal(JSON.parse(options.body).company_id, 6)
    return Response.json({ success: true, data: { token: 'malex-test-token', customer_id: '12' } })
  })
  assert.deepEqual(await adapter.authenticate(), { token: 'malex-test-token', customerId: 12 })
  assert.equal(adapter.getShipmentUrl(), 'https://online.malexexpress.online/docket_api/create_docket')
  assert.throws(() => createAdapter({ ...malex, shipment_api_url: 'https://portal.trustparcelservices.com/docket_api/create_docket' }).getShipmentUrl(), /official HTTPS/)
  assert.equal(authMock.mock.callCount(), 1)

  const url = accountTrackmateTrackingUrl('MX123', malex, { customer_code: 'MALEX-TEST' })
  assert.equal(url.href, 'https://admin.malexexpress.online/api/tracking_api/get_tracking_data?api_company_id=6&customer_code=MALEX-TEST&tracking_no=MX123')
})

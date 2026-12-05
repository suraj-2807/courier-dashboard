import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, mock, test } from 'node:test'
import express from 'express'
import jwt from 'jsonwebtoken'
import { collectVendorArtifacts, fetchPrintAwb, printAwbUrl } from '../src/services/vendorArtifacts.service.js'
import authMiddleware from '../src/middlewares/auth.middleware.js'

const paceShipment = 'https://cloud.pacegroupintl.com/api/v1/Awbentry/Awbentry'
const pacePrint = 'https://cloud.pacegroupintl.com/api/v1/Awbentry/printawb'
const pdf = text => Buffer.from(`%PDF-1.4\n${text}\n%%EOF\n`)
const label = (filename, body) => ({ filename, file_type: 'application/pdf', label: pdf(body).toString('base64') })

test('extracts the three document entries and the forwarding number from a vendor push response', () => {
  const input = {
    data: { awb_no: 12345, forwording_no: '001234567890' },
    labels: [
      label('vendor_shipper_copy.pdf', 'shipper copy bytes'),
      label('vendor_box_label.pdf', 'box label bytes'),
      label('generated_label_1.pdf', 'carrier label bytes'),
      label('duplicate.pdf', 'box label bytes')
    ]
  }
  const { forwarding, documents } = collectVendorArtifacts(JSON.stringify(input), null, ['12345'])
  assert.deepEqual(forwarding, [{ slot: 1, number: '001234567890' }])
  assert.deepEqual(documents.map(d => d.filename), input.labels.slice(0, 3).map(d => d.filename))
  assert.deepEqual(documents[2].bytes, pdf('carrier label bytes'))
  assert.equal(new Set(documents.map(d => d.id)).size, 3)
})

test('merges forwarding slots independently, preserving a blank first slot and ignoring own AWBs', () => {
  assert.deepEqual(collectVendorArtifacts(
    { Response: { ForwardingNo: 'FWD-ONE' } },
    { Response: { ForwardingNo: '', ForwardingNo1: '0000298' } }, ['AWB']
  ).forwarding, [{ slot: 1, number: 'FWD-ONE' }, { slot: 2, number: '0000298' }])
  assert.deepEqual(collectVendorArtifacts(null, { ForwardingNo: 'AWB', ForwardingNo1: '00298' }, ['awb']).forwarding,
    [{ slot: 2, number: '00298' }])
  assert.deepEqual(collectVendorArtifacts(null, { ForwardingNo: '0012', ForwardingNo1: '0012' }).forwarding,
    [{ slot: 1, number: '0012' }])
})

test('verifies file bytes and strips unsafe filename paths and non-HTTPS links', () => {
  const documents = collectVendorArtifacts({
    documents: [
      label('../../packing\r\nlist.exe', 'packing list'),
      { filename: 'invalid.pdf', base64: Buffer.from('<script>alert(1)</script>').toString('base64') },
      { filename: 'invalid.pdf', url: 'javascript:alert(1)' },
      { filename: 'carrier.pdf', url: 'https://documents.example.com/label.pdf' }
    ]
  }).documents
  assert.deepEqual(documents.map(d => d.filename), ['packing__list.pdf', 'carrier.pdf'])
  assert.equal(documents[0].mime, 'application/pdf')
  assert.equal(documents[1].url, 'https://documents.example.com/label.pdf')
})

test('uses the configured Xpresion shipment host and does not send credentials to other origins', async () => {
  assert.equal(printAwbUrl('pace', paceShipment), pacePrint)
  assert.equal(printAwbUrl('atlantic', 'https://cloud.atlanticcourier.net/api/v1/Awbentry/Awbentry'),
    'https://cloud.atlanticcourier.net/api/v1/Awbentry/printawb')
  assert.equal(printAwbUrl('pace', 'https://example.com/api/v1/Awbentry/Awbentry'), null)
  assert.equal(printAwbUrl('pace', 'https://other@cloud.pacegroupintl.com/api/v1/Awbentry/Awbentry'), null)
  assert.equal(printAwbUrl('pacific', 'https://eship.pacificexp.net/api/v1/Docket/CreateDocket'), null)

  const credentials = { user_id: 'fake-id', password: 'fake-test-password', customer_code: '1234' }
  const issued = {
    ResponseCode: 'RT01', Status: 'Success', ErrorCode: '0', AWBNo: '00093',
    ForwardingNo: '111', ForwardingNo1: '222', Performa: pdf('pro forma').toString('base64'),
    Password: 'echoed-credential'
  }
  const fakeFetch = async (url, options) => {
    assert.equal(url, pacePrint)
    assert.equal(options.redirect, 'error')
    assert.deepEqual(JSON.parse(options.body), {
      UserID: 'fake-id', Password: 'fake-test-password', CustomerCode: '1234', AWBNo: '00093', RequiredPerforma: 'Y'
    })
    return Response.json({ Response: issued })
  }
  const response = await fetchPrintAwb(pacePrint, credentials, '00093', fakeFetch)
  assert.deepEqual(response, {
    ForwardingNo: '111', ForwardingNo1: '222',
    documents: [{ filename: 'pro_forma_invoice.pdf', base64: issued.Performa }]
  })
  await assert.rejects(fetchPrintAwb(pacePrint, credentials, '00093', async () => Response.json({ ...issued, AWBNo: 'other' })),
    /did not confirm/)
})

let lookupCount = 0
let vendorAvailable = true
let sparseVendorResponse = false
let cache
const shipment = {
  id: 13, vendor_awb_number: '00093', tracking_number: 'OUR-93', vendor_config_id: 9,
  vendor_code: 'pace', shipment_api_url: paceShipment, is_active: true,
  auth_credentials: { UserID: 'test-id', Password: 'test-only', CustomerCode: '009' },
  vendor_raw_response: JSON.stringify({ labels: [label('vendor_box_label.pdf', 'box label')] })
}

mock.module('../src/config/db.js', {
  namedExports: {
    query: async (sql, params) => {
      if (sql.includes('FROM shipments s')) return Number(params[0]) === 13 ? [shipment] : []
      assert.deepEqual(params, [13, 9, '00093'])
      return cache ? [{ response_json: cache, age_seconds: 0 }] : []
    },
    execute: async (sql, params) => {
      assert.match(sql, /ON DUPLICATE KEY UPDATE/)
      assert.deepEqual(params.slice(1), [13, 9, '00093'])
      cache = params[0]
    }
  }
})
const { getVendorArtifacts, downloadVendorArtifact } = await import('../src/modules/bookings/vendorArtifacts.controller.js')
const fetchLocal = globalThis.fetch
mock.method(globalThis, 'fetch', async (url) => {
  assert.equal(url, pacePrint)
  lookupCount += 1
  if (!vendorAvailable) return Response.json({}, { status: 503 })
  if (sparseVendorResponse) return Response.json({ Status: 'Success', AWBNo: '00093', ForwardingNo: 'NEW-1' })
  return Response.json({
    Status: 'Success', AWBNo: '00093', ErrorCode: '0', ForwardingNo: 'A123', ForwardingNo1: 'B456',
    Pdfdownload: pdf('waybill bytes').toString('base64'), AuxLbl: pdf('auxiliary label bytes').toString('base64')
  })
})

process.env.JWT_SECRET = 'vendor-artifacts-integration-test'
const token = jwt.sign({ id: 5, role: 'operator' }, process.env.JWT_SECRET)
const app = express()
app.get('/bookings/:id/vendor-artifacts', authMiddleware, getVendorArtifacts)
app.get('/bookings/:id/vendor-artifacts/:documentId', authMiddleware, downloadVendorArtifact)
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => server.close())
const base = `http://127.0.0.1:${server.address().port}/bookings`
const auth = { headers: { Authorization: `Bearer ${token}` } }

test('booking endpoints require auth and serve exactly the selected file from the correct booking', async () => {
  const listURL = base + '/13/vendor-artifacts'
  assert.equal((await fetchLocal(listURL)).status, 401)
  assert.equal(lookupCount, 0)
  const [first, concurrent] = await Promise.all([fetchLocal(listURL, auth), fetchLocal(listURL, auth)])
  assert.equal(first.status, 200)
  const list = await first.json()
  assert.deepEqual(await concurrent.json(), list)
  assert.deepEqual(list.forwarding, [{ slot: 1, number: 'A123' }, { slot: 2, number: 'B456' }])
  assert.deepEqual(list.documents.map(d => d.filename), ['vendor_box_label.pdf', 'vendor_awb_copy.pdf', 'auxiliary_label.pdf'])
  assert.equal(lookupCount, 1)
  assert.ok(list.documents.every(d => 'id' in d && !('base64' in d) && !('bytes' in d)))

  const downloadURL = `${listURL}/${list.documents[2].id}`
  assert.equal((await fetchLocal(downloadURL)).status, 401)
  const document = await fetchLocal(downloadURL, auth)
  assert.equal(document.status, 200)
  assert.match(document.headers.get('content-disposition'), /^attachment; filename="auxiliary_label\.pdf"/)
  assert.equal(document.headers.get('content-type'), 'application/pdf')
  assert.deepEqual(Buffer.from(await document.arrayBuffer()), pdf('auxiliary label bytes'))
  assert.equal(lookupCount, 1)
  assert.equal((await fetchLocal(downloadURL.replace('/13/', '/12/'), auth)).status, 404)

  sparseVendorResponse = true
  const refreshed = await (await fetchLocal(listURL + '?refresh=1', auth)).json()
  assert.deepEqual(refreshed.forwarding, [{ slot: 1, number: 'NEW-1' }, { slot: 2, number: 'B456' }])
  assert.deepEqual(refreshed.documents, list.documents)
  vendorAvailable = false
  const stale = await (await fetchLocal(listURL + '?refresh=1', auth)).json()
  assert.match(stale.warning, /lookup failed/)
  assert.deepEqual(stale.forwarding, refreshed.forwarding)
  assert.deepEqual(stale.documents, list.documents)
})

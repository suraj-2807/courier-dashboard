import { createHash } from 'node:crypto'

const MAX_DOCUMENT_BYTES = 6 * 1024 * 1024
const carrierOrigins = new Map([
  ['pace', 'https://cloud.pacegroupintl.com'],
  ['atlantic', 'https://cloud.atlanticcourier.net'],
  ['atlanticcourier', 'https://cloud.atlanticcourier.net'],
  ['atlantic_courier', 'https://cloud.atlanticcourier.net'],
  ['pacific', 'https://eship.pacificexp.net'],
  ['pacifc', 'https://eship.pacificexp.net'],
  ['pacificexpress', 'https://eship.pacificexp.net'],
  ['pacific_express', 'https://eship.pacificexp.net']
])

export function printAwbUrl(vendorCode, shipmentUrl) {
  const origin = carrierOrigins.get(String(vendorCode || '').toLowerCase().trim())
  if (!origin || !shipmentUrl) return null
  try {
    const url = new URL(shipmentUrl)
    if (url.origin !== origin || url.username || url.password ||
        !/^\/api\/v1\/awbentry\/awbentry\/?$/i.test(url.pathname)) return null
    return new URL('/api/v1/Awbentry/printawb', origin).href
  } catch {
    return null
  }
}

const keyOf = key => key.toLowerCase().replace(/[^a-z0-9]/g, '')
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const namedFields = value => new Map(Object.entries(value || {}).map(([key, item]) => [keyOf(key), item]))

function responseLayers(raw) {
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return [] }
  }
  if (!object(raw)) return []
  const fields = namedFields(raw)
  const nested = [fields.get('response'), fields.get('data')].filter(object)
  return [raw, ...nested, ...nested.map(layer => namedFields(layer).get('data')).filter(object)]
}

const primaryForwardingKeys = [
  'forwardingno', 'forwordingno', 'forwardingnumber', 'forwardingawb', 'carriertrackingno', 'carrierno', 'fwdno',
  'vendorawbno1', 'vendorawbno', 'secondaryawb', 'vendorawb2', 'awb2'
]
const secondaryForwardingKeys = [
  'forwardingno2', 'forwordingno2', 'forwardingnumber2', 'forwardingawb2', 'fwdno2',
  'vendorawbno2', 'secondaryawb2'
]
const firstNumberedKeys = ['forwardingno1', 'forwordingno1', 'forwardingnumber1', 'forwardingawb1', 'fwdno1']

function forwardingCandidates(fields, slot) {
  const usesNumberedSlots = !primaryForwardingKeys.slice(0, 4).some(key => validForwardingNumber(fields.get(key)))
    && secondaryForwardingKeys.slice(0, 5).some(key => validForwardingNumber(fields.get(key)))
  const keys = slot === 1
    ? [...primaryForwardingKeys, ...(usesNumberedSlots ? firstNumberedKeys : [])]
    : [...(!usesNumberedSlots ? firstNumberedKeys : []), ...secondaryForwardingKeys]
  return keys.map(key => fields.get(key))
}

export function collectForwardingNumbers(sources, ownAwbs = []) {
  const fields = sources.flatMap(responseLayers).map(namedFields)
  const forwarding = []
  const seen = new Set()
  for (const slot of [1, 2]) {
    const number = fields.flatMap(layer => forwardingCandidates(layer, slot))
      .map(value => validForwardingNumber(value, ownAwbs))
      .find(value => value && !seen.has(value.toUpperCase()))
    if (number) {
      seen.add(number.toUpperCase())
      forwarding.push({ slot, number })
    }
  }
  return forwarding
}

export function validForwardingNumber(value, ownAwbs = []) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  const number = String(value).trim()
  const key = number.toUpperCase()
  if (!number || number.length > 100 || /^(?:0+|NULL|UNDEFINED|N[\/.]?A\.?|NONE|[-.–—]+)$/i.test(number)) return ''
  return ownAwbs.some(awb => String(awb || '').trim().toUpperCase() === key) ? '' : number
}

const documentFields = new Map([
  ['pdfdownload', 'Vendor AWB Copy'],
  ['waybill', 'Vendor AWB Copy'],
  ['shippercopy', 'Shipper Copy'],
  ['boxlabel', 'Box Label'],
  ['label', 'Shipping Label'],
  ['shippinglabel', 'Shipping Label'],
  ['forwarderlabel', 'Forwarder Label'],
  ['proformainvoice', 'Pro Forma Invoice'],
  ['dpdlabel', 'DPD Label'],
  ['auxlbl', 'Auxiliary Label'],
  ['performa', 'Pro Forma Invoice'],
  ['proforma', 'Pro Forma Invoice'],
  ['pdf', 'Vendor PDF'],
  ['invoice', 'Vendor Invoice'],
  ['invoicepdf', 'Vendor Invoice'],
  ['commercialinvoice', 'Commercial Invoice'],
  ['customsdocument', 'Customs Document'],
  ['packinglist', 'Packing List'],
  ['manifest', 'Manifest'],
  ['additionaldocument', 'Additional Document'],
  ['attachment', 'Attachment'],
  ['document', 'Vendor Document']
])
const documentLists = new Set(['labels', 'documents', 'attachments', 'additionaldocuments'])

function attachmentData(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const text = value.trim()
  if (/^https:\/\//i.test(text)) {
    try {
      const url = new URL(text)
      if (url.username || url.password) return null
      return { url: url.href }
    } catch { return null }
  }
  if (text.length > MAX_DOCUMENT_BYTES * 1.4) return null

  let bytes
  if (text.startsWith('^XA') && text.includes('^XZ')) {
    bytes = Buffer.from(text)
  } else {
    const base64 = text.replace(/^data:[^;,]+;base64,/i, '').replace(/\s/g, '')
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 === 1) return null
    bytes = Buffer.from(base64, 'base64')
  }
  if (bytes.length > MAX_DOCUMENT_BYTES) return null

  const prefix = bytes.subarray(0, 8)
  const ascii = prefix.toString('ascii')
  if (ascii.startsWith('%PDF-')) return { bytes, mime: 'application/pdf', extension: 'pdf' }
  if (prefix.equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { bytes, mime: 'image/png', extension: 'png' }
  if (prefix.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return { bytes, mime: 'image/jpeg', extension: 'jpg' }
  if (ascii.startsWith('^XA') && bytes.includes('^XZ')) return { bytes, mime: 'text/plain', extension: 'zpl' }
  return null
}

function attachment(item, label) {
  const fields = namedFields(object(item) ? item : {})
  const data = attachmentData(typeof item === 'string' ? item
    : fields.get('base64') || fields.get('content') || fields.get('label') ||
      fields.get('pdf') || fields.get('invoice') || fields.get('document') || fields.get('file') ||
      fields.get('filecontent') || fields.get('pdfbase64') || fields.get('labelurl') ||
      fields.get('url') || fields.get('downloadurl') || fields.get('fileurl') || fields.get('documenturl'))
  if (!data) return null
  const name = String(fields.get('filename') || fields.get('name') || '').split(/[/\\]/).at(-1)
    .replace(/[^\p{L}\p{N}.() _-]/gu, '_').replace(/^\.+/, '').trim().slice(0, 120)
  const defaultName = label.toLowerCase().replace(/[^a-z0-9]+/g, '_')
  const filename = data.bytes ? `${name.replace(/\.[^.]+$/, '') || defaultName}.${data.extension}`
    : name || defaultName
  const displayName = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
  const title = label === 'Vendor Document' && name ? displayName[0].toUpperCase() + displayName.slice(1) : label
  const id = createHash('sha256').update(data.bytes || data.url).digest('hex')
  return { id, filename, title, role: documentRole(label, filename), ...data }
}

function documentRole(label, filename) {
  const name = keyOf(filename.replace(/\.[^.]+$/, ''))
  if (['Vendor AWB Copy', 'Shipper Copy'].includes(label) ||
      /^(?:vendor)?(?:awbcopy|waybill|shippercopy|shippingbill)(?:[0-9].*)?$/.test(name)) return 'awb'
  if (['Vendor Invoice', 'Commercial Invoice', 'Pro Forma Invoice'].includes(label) ||
      /^(?:vendor|commercial|proforma|performa|freeform)?invoice(?:[0-9].*)?$/.test(name)) return 'invoice'
  if (label === 'Box Label' || /^(?:vendor)?(?:box|barcode)label(?:[0-9].*)?$/.test(name)) return 'box'
  if (label === 'Shipping Label' || /^(?:vendorlabel|shippinglabel|label)$/.test(name)) return 'shipping-label'
  return 'additional'
}

function documentsFrom(layers) {
  const documents = new Map()
  function add(item, label) {
    const entry = attachment(item, label)
    if (entry && !documents.has(entry.id)) documents.set(entry.id, entry)
  }

  for (const layer of layers) {
    for (const [key, item] of namedFields(layer)) {
      if (documentLists.has(key)) {
        if (Array.isArray(item)) {
          for (const document of item.slice(0, 40)) add(document, 'Vendor Document')
        } else if (object(item)) {
          add(item, 'Vendor Document')
        }
      } else {
        const label = documentFields.get(key.replace(/(?:url|base64)$/, ''))
        if (label) add(item, label)
      }
    }
  }
  return [...documents.values()]
}

// The print response takes precedence per field. Empty later values preserve
// numbers and distinct files already supplied with the original shipment.
export function collectVendorArtifacts(pushResponse, printResponse, ownAwbs = []) {
  const pushLayers = responseLayers(pushResponse)
  const printLayers = responseLayers(printResponse)
  return {
    forwarding: collectForwardingNumbers([printResponse, pushResponse], ownAwbs),
    documents: documentsFrom([...pushLayers, ...printLayers])
  }
}

export const documentSummary = ({ id, filename, title, role, mime, url }) => ({
  id, filename, title, role, ...(mime && { mime }), ...(url && { url })
})

export async function fetchPrintAwb(url, credentials, awb, request = fetch) {
  const UserID = String(credentials.user_id || credentials.username || credentials.UserID || '').trim()
  const Password = credentials.password || credentials.Password
  const usesCustomerCodeFallback = [carrierOrigins.get('atlantic'), carrierOrigins.get('pacific')].includes(new URL(url).origin)
  const CustomerCode = String(credentials.customer_code || credentials.CustomerCode || (usesCustomerCodeFallback ? UserID : '')).trim()
  if (!UserID || !Password || !CustomerCode) throw new Error('The carrier API account needs a User ID, password and customer code.')

  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ UserID, Password, CustomerCode, AWBNo: awb, RequiredPerforma: 'Y' }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw new Error('The carrier could not return the AWB details.')

  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) throw new Error('The carrier document response is too large.')
    chunks.push(chunk)
  }
  const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const resolved = namedFields(responseLayers(raw).find(layer => namedFields(layer).has('awbno')))
  const status = String(resolved.get('status') || '').toLowerCase()
  const error = String(resolved.get('errorcode') ?? '0')
  const code = String(resolved.get('responsecode') || '').toUpperCase()
  if (String(resolved.get('awbno') || '').trim() !== awb || error !== '0' ||
      !(status === 'success' || (!status && code === 'RT01'))) {
    throw new Error('The carrier did not confirm the requested AWB.')
  }

  // Persist only forwarding and document data. Exclude request credentials and
  // any unrelated fields returned by the upstream service.
  const { forwarding, documents } = collectVendorArtifacts(null, raw, [awb])
  return {
    ...Object.fromEntries(forwarding.map(({ slot, number }) => [slot === 1 ? 'ForwardingNo' : 'ForwardingNo1', number])),
    documents: documents.map(doc => ({
      filename: doc.filename,
      ...(doc.bytes ? { base64: doc.bytes.toString('base64') } : { url: doc.url })
    }))
  }
}

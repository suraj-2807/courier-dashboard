import FlySwiftAdapter from './FlySwiftAdapter.js'
import { parseCredentials } from './PacificAdapter.js'

const trustParcel = {
  name: 'Trust Parcel',
  companyId: 15,
  portalOrigin: 'https://portal.trustparcelservices.com',
  trackingOrigin: 'https://admin.trustparcelservices.com'
}
const vendors = new Map([
  ['trust_parcel', trustParcel],
  ['trust_parcel_uk', trustParcel],
  ['malex', {
    name: 'Malex Express',
    companyId: 6,
    portalOrigin: 'https://online.malexexpress.online',
    trackingOrigin: 'https://admin.malexexpress.online'
  }]
])

export const accountTrackmateVendorCodes = [...vendors.keys()]
const normalizeCode = code => String(code ?? '').trim().toLowerCase()

export function isAccountTrackmateVendor(config, vendorCode = '') {
  return vendors.has(normalizeCode(vendorCode)) || vendors.has(normalizeCode(config?.vendor_code))
}

function accountEndpoint(configured, vendor, pathname, origin = vendor.portalOrigin) {
  const url = new URL(configured?.trim() || pathname, origin)
  if (url.origin !== origin || url.pathname !== pathname || url.username || url.password || url.search || url.hash) {
    throw new Error(`${vendor.name} requires the official HTTPS ${pathname} endpoint`)
  }
  return url
}

export function accountTrackmateTrackingUrl(awb, config, credentials) {
  const vendor = vendors.get(normalizeCode(config.vendor_code))
  const customerCode = String(credentials.customer_code || '').trim()
  if (!customerCode) throw new Error(`${vendor.name} tracking requires the account customer code`)

  const url = accountEndpoint(config.tracking_api_url, vendor, '/api/tracking_api/get_tracking_data', vendor.trackingOrigin)
  url.searchParams.set('api_company_id', credentials.company_code || credentials.company_id || vendor.companyId)
  url.searchParams.set('customer_code', customerCode)
  url.searchParams.set('tracking_no', awb)
  return url
}

export default class AccountTrackmateAdapter extends FlySwiftAdapter {
  constructor(config) {
    super(config)
    this.vendor = vendors.get(normalizeCode(config.vendor_code))
  }

  async authenticate() {
    const credentials = parseCredentials(this.config.auth_credentials)
    const email = String(credentials.username || credentials.email || credentials.user_id || '').trim()
    const password = credentials.password
    if (!email || !password) throw new Error(`Set the ${this.vendor.name} account email and password in API Settings`)

    const companyId = Number(credentials.company_code || credentials.company_id || this.vendor.companyId)
    if (!Number.isInteger(companyId) || companyId <= 0) throw new Error(`${this.vendor.name} requires a numeric company ID`)

    const url = accountEndpoint(this.config.auth_url, this.vendor, '/docket_api/get_token')
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company_id: companyId, email, password }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) throw new Error(`${this.vendor.name} authentication failed (HTTP ${response.status})`)

    const { success, data } = await response.json()
    const token = data?.token
    const customerId = Number(data?.customer_id)
    if (success !== true || typeof token !== 'string' || !token.trim() || !Number.isInteger(customerId) || customerId <= 0) {
      throw new Error(`${this.vendor.name} authentication did not return a token and customer ID. Check the account credentials and company ID.`)
    }
    return { token, customerId }
  }

  getShipmentUrl() {
    return accountEndpoint(this.config.shipment_api_url, this.vendor, '/docket_api/create_docket').href
  }

  buildHeaders({ token }) {
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  }

  buildPayload(shipment, authContext) {
    const service = String(shipment.service_code || shipment.api_service_code || shipment.service || '').trim()
    const product = String(shipment.product_code || '').trim()
    if (!service || !product) throw new Error(`Select the account’s ${this.vendor.name} service code and product code before pushing`)
    if (!shipment.sender_gstin_type?.trim() || !shipment.sender_gstin_no?.trim()) {
      throw new Error(`${this.vendor.name} requires the shipper’s identity document type and number`)
    }

    const payload = super.buildPayload({ ...shipment, service, product_code: product }, authContext)
    // Trackmate's generic defaults include placeholder KYC file links for older integrations.
    payload.kyc_details = payload.kyc_details.filter(document => !/\/default_kyc_(front|back)\.jpg(?:$|[?#])/i.test(document.file_path))
    if (isAccountTrackmateVendor(null, payload.api_vendor_code)) delete payload.api_vendor_code
    if (!shipment.otp && !shipment.dhl_otp && !shipment.dhl_service) {
      delete payload.dhl_otp
      delete payload.dhl_service
    }
    return payload
  }

  parseResponse(response) {
    if (String(response?.success) !== 'true') {
      const { errorMessage } = super.parseResponse({ ...response, success: false, labels: [] })
      return { success: false, awbNumber: '', errorMessage }
    }

    const data = response.data || {}
    const awb = String(data.tracking_number || data.tracking_no || data.awb_no ||
      response.tracking_number || response.tracking_no || response.awb_no || '').trim()
    if (!/^[a-z0-9-]{1,100}$/i.test(awb)) {
      return { success: false, awbNumber: '', errorMessage: `${this.vendor.name} did not return a valid AWB. Check the vendor portal before retrying the push.` }
    }

    return super.parseResponse({
      ...response,
      data: { ...data, awb_no: awb, tracking_number: awb },
      labels: response.labels || data.labels
    })
  }
}

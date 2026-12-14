import FlySwiftAdapter from './FlySwiftAdapter.js'
import { parseCredentials } from './PacificAdapter.js'

export const TRUST_PARCEL_CODE = 'trust_parcel'
export const TRUST_PARCEL_UK_CODE = 'trust_parcel_uk'
const portalOrigin = 'https://portal.trustparcelservices.com'
const trackingOrigin = 'https://admin.trustparcelservices.com'

export function isTrustParcelVendor(config, vendorCode = '') {
  return [vendorCode, config?.vendor_code].some(code =>
    [TRUST_PARCEL_CODE, TRUST_PARCEL_UK_CODE].includes(String(code ?? '').trim().toLowerCase())
  )
}

function trustParcelEndpoint(configured, origin, pathname) {
  const url = new URL(configured?.trim() || pathname, origin)
  if (url.origin !== origin || url.pathname !== pathname || url.username || url.password || url.search || url.hash) {
    throw new Error(`Trust Parcel requires the official HTTPS ${pathname} endpoint`)
  }
  return url
}

export function trustParcelTrackingUrl(awb, config, credentials) {
  const customerCode = String(credentials.customer_code || '').trim()
  if (!customerCode) throw new Error('Trust Parcel tracking requires the account customer code')

  const url = trustParcelEndpoint(config?.tracking_api_url, trackingOrigin, '/api/tracking_api/get_tracking_data')
  url.searchParams.set('api_company_id', credentials.company_code || credentials.company_id || '15')
  url.searchParams.set('customer_code', customerCode)
  url.searchParams.set('tracking_no', awb)
  return url
}

export default class TrustParcelAdapter extends FlySwiftAdapter {
  async authenticate() {
    const credentials = parseCredentials(this.config.auth_credentials)
    const email = String(credentials.username || credentials.email || credentials.user_id || '').trim()
    const password = credentials.password
    if (!email || !password) throw new Error('Set the Trust Parcel account email and password in API Settings')

    const companyId = Number(credentials.company_code || credentials.company_id || 15)
    if (!Number.isInteger(companyId) || companyId <= 0) throw new Error('Trust Parcel requires a numeric company ID')

    const url = trustParcelEndpoint(this.config.auth_url, portalOrigin, '/docket_api/get_token')
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company_id: companyId, email, password }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) throw new Error(`Trust Parcel authentication failed (HTTP ${response.status})`)

    const { success, data } = await response.json()
    const token = data?.token
    const customerId = Number(data?.customer_id)
    if (success !== true || typeof token !== 'string' || !token.trim() || !Number.isInteger(customerId) || customerId <= 0) {
      throw new Error('Trust Parcel authentication did not return a token and customer ID. Check the account credentials and company ID.')
    }
    return { token, customerId }
  }

  getShipmentUrl() {
    return trustParcelEndpoint(this.config.shipment_api_url, portalOrigin, '/docket_api/create_docket').href
  }

  buildHeaders({ token }) {
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  }

  buildPayload(shipment, authContext) {
    const service = String(shipment.service_code || shipment.api_service_code || shipment.service || '').trim()
    const product = String(shipment.product_code || '').trim()
    if (!service || !product) throw new Error('Select the account’s Trust Parcel service code and product code before pushing')
    if (!shipment.sender_gstin_type?.trim() || !shipment.sender_gstin_no?.trim()) {
      throw new Error('Trust Parcel requires the shipper’s identity document type and number')
    }

    const payload = super.buildPayload({ ...shipment, service, product_code: product }, authContext)
    // Trackmate's generic defaults include placeholder KYC file links for older integrations.
    payload.kyc_details = payload.kyc_details.filter(document => !/\/default_kyc_(front|back)\.jpg(?:$|[?#])/i.test(document.file_path))
    if (isTrustParcelVendor(null, payload.api_vendor_code)) delete payload.api_vendor_code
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
      return { success: false, awbNumber: '', errorMessage: 'Trust Parcel did not return a valid AWB. Check the vendor portal before retrying the push.' }
    }

    return super.parseResponse({
      ...response,
      data: { ...data, awb_no: awb, tracking_number: awb },
      labels: response.labels || data.labels
    })
  }
}

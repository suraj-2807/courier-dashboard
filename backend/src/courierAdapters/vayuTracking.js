const VAYU_TRACKING_URL = 'https://admin.vayuexpress.uk/api/tracking_api/get_tracking_data'

export function isVayuVendor(config, vendorCode = '') {
  return [vendorCode, config?.vendor_code, config?.name].some(value =>
    /^vayu(?:[ _-]?express)?$/i.test(String(value ?? '').trim())
  )
}

export function vayuTrackingUrl(awb, config, credentials) {
  const customerCode = String(credentials.customer_code || credentials.accode || credentials.acc_code || '').trim()
  if (!customerCode) throw new Error('Vayu tracking requires a customer code')

  const url = new URL(config.tracking_api_url?.trim() || VAYU_TRACKING_URL)
  if (url.protocol !== 'https:' || !['admin.vayuexpress.uk', 'online.vayuexpress.uk'].includes(url.hostname)) {
    throw new Error('Vayu tracking requires a Vayu HTTPS endpoint')
  }
  url.searchParams.set('api_company_id', credentials.api_company_id || credentials.company_code || credentials.company_id || '8')
  url.searchParams.set('customer_code', customerCode)
  url.searchParams.set('tracking_no', awb)
  return url
}

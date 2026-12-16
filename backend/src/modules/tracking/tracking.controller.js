import { getPaceTrackingSettings, isPaceVendor } from '../../courierAdapters/PaceAdapter.js'
import { isVayuVendor, vayuTrackingUrl } from '../../courierAdapters/vayuTracking.js'
import { isAccountTrackmateVendor, accountTrackmateTrackingUrl } from '../../courierAdapters/AccountTrackmateAdapter.js'
import { query } from '../../config/db.js'
import { collectForwardingNumbers } from '../../services/vendorArtifacts.service.js'
import { decrypt } from '../../utils/encryption.js'
import { newestTrackingEventFirst } from './trackingEventTime.js'

// ─── Helper: safely parse credentials (encrypted or plain JSON) ────
function parseCredentials(raw) {
  if (!raw) return {}
  if (typeof raw === 'object' && raw !== null) return raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { return JSON.parse(trimmed) } catch (e) {}
    }
    try {
      const decrypted = decrypt(trimmed)
      if (decrypted) {
        return typeof decrypted === 'object' ? decrypted : JSON.parse(decrypted)
      }
    } catch (e) {}
    try { return JSON.parse(trimmed) } catch (e) {}
  }
  return {}
}

function determineCurrentStageAndStatus(events = [], initialStatus = '') {
  let highestStage = 'booked'
  let highestWeight = 0
  let latestStatus = initialStatus || 'In Progress'

  const evaluateText = (txt) => {
    if (!txt) return
    const s = String(txt).toLowerCase().trim()
    if (/delivered|dlvd|signed by|proof of delivery|\bpod\b|proof|delivery\s*order.*collected|d[\.\/]?o[\.\/]?\s*collected|\bdo\s*collected\b|\bdo\s*\(do\)\s*collected\b|\bcollected\s*(?:by\s*)?(?:consignee|customer|agent|receiver)\b/i.test(s) && !/out for delivery/i.test(s)) {
      if (highestWeight < 4) { highestWeight = 4; highestStage = 'delivered'; latestStatus = txt }
    } else if (/out for delivery|ofd|with courier|out for del|today.*delivery|for delivery/i.test(s)) {
      if (highestWeight < 3) { highestWeight = 3; highestStage = 'out_for_delivery'; latestStatus = txt }
    } else if (/transit|depart|arriv|custom|hub|facility|tranship|clearance|flight|in-transit|scan|hold|processing/i.test(s)) {
      if (highestWeight < 2) { highestWeight = 2; highestStage = 'in_transit'; latestStatus = txt }
    } else if (/picked|pickup|received|origin scan|manifest|booked|label|\bcollected\b/i.test(s)) {
      if (highestWeight < 1) { highestWeight = 1; highestStage = 'picked_up'; latestStatus = txt }
    }
  }

  // 1. Evaluate initial status
  evaluateText(initialStatus)

  // 2. Evaluate all events
  if (Array.isArray(events) && events.length > 0) {
    for (const ev of events) {
      evaluateText(ev.status || ev.event_description || ev.event || '')
    }
  }

  const newestEventText = events.length > 0 ? (events[events.length - 1]?.status || events[0]?.status) : ''
  if (!latestStatus || latestStatus === 'In Progress') {
    latestStatus = newestEventText || initialStatus || 'In Progress'
  }

  return { currentStage: highestStage, currentStatus: latestStatus }
}

// ─── Pacific Express Tracking ──────────────────────────────────────
async function trackPacific(awb, config) {
  const pace = isPaceVendor(config) ? getPaceTrackingSettings(config) : null
  const vendorName = pace ? 'Pace Group International' : 'Pacific Express'
  const vendorCode = pace ? 'pace' : 'pacific'
  const creds = parseCredentials(config.auth_credentials)
  const userId = pace?.userId || creds.user_id || creds.username || creds.UserID || process.env.PACIFIC_LEGACY_USER_ID
  const password = pace?.password || creds.password || creds.Password || process.env.PACIFIC_LEGACY_PASSWORD
  if (!userId || !password) throw new Error('Pacific tracking credentials are missing')

  let trackingUrl = pace?.trackingUrl || config.tracking_api_url || 'https://eship.pacificexp.net/api/v1/Tracking/Tracking'
  if (trackingUrl && !trackingUrl.startsWith('http://') && !trackingUrl.startsWith('https://')) {
    trackingUrl = `https://${trackingUrl}`
  }

  const startTime = Date.now()
  const response = await fetch(trackingUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      UserID: userId,
      Password: password,
      AWBNo: String(awb).trim(),
      Type: 'A'
    })
  })

  const latencyMs = Date.now() - startTime

  if (!response.ok) {
    throw new Error(`${vendorName} tracking API returned status ${response.status}`)
  }

  const rawText = await response.text()
  let data = {}
  try {
    data = JSON.parse(rawText)
  } catch (e) {
    throw new Error(`${vendorName} tracking returned non-JSON response`)
  }

  // Support both flat ResponseCode and nested data.Response
  const resObj = data.Response || data

  if (resObj.ErrorCode !== '0' && resObj.ResponseCode !== 'RT01' && String(resObj.ErrorDisc || '').toLowerCase() !== 'success') {
    throw new Error(resObj.ErrorDisc || `${vendorName} tracking failed: invalid response`)
  }

  const tracking = (Array.isArray(resObj.Tracking) ? resObj.Tracking[0] : resObj.Tracking) || {}
  const events = (Array.isArray(resObj.Events) ? resObj.Events : []).map(ev => ({
    date: ev.EventDate1 || ev.EventDate || '',
    time: ev.EventTime1 || ev.EventTime || '',
    location: ev.Location || '',
    status: ev.Status || '',
    rawDate: ev.EventDate || '',
    rawTime: ev.EventTime || ''
  }))

  // Determine current status & stage accurately across all timeline events
  const { currentStage, currentStatus: statusString } = determineCurrentStageAndStatus(events, tracking.Status || '')

  // Extract secondary AWB (FedEx / UPS / DHL AWB 2)
  const secondaryAwb = tracking.VendorAWBNo2 || tracking.VendorAWBNo1 || tracking.VendorAWBNo || tracking.VendorAwbNo2 || tracking.VendorAwbNo1 || tracking.VendorAwbNo || ''
  const secondaryCarrier = tracking.VendorName2 || tracking.VendorName || tracking.Vendor_Code1 || tracking.Vendor_Code || ''

  return {
    vendor: vendorName,
    vendorCode,
    shipmentInfo: {
      awbNo: tracking.AWBNo || awb,
      vendorAwbNo: secondaryAwb,
      forwardingNumbers: collectForwardingNumbers([tracking, resObj], [awb, tracking.AWBNo]),
      secondaryCarrier: secondaryCarrier,
      bookingDate: tracking.BookingDate1 || tracking.BookingDate || '',
      origin: tracking.Origin || '',
      originCountry: tracking.Origin_Country || 'INDIA',
      destination: tracking.Destination || '',
      destinationCountry: tracking.Destination_Country || '',
      consignee: tracking.Consignee || '',
      shipperName: tracking.Shipper_Name || '',
      vendorName: tracking.VendorName || vendorName,
      serviceName: tracking.ServiceName || '',
      weight: tracking.Weight || '',
      refNo: tracking.RefNo || '',
      deliveryDate: tracking.DeliveryDate1 || tracking.DeliveryDate || '',
      deliveryTime: tracking.DeliveryTime1 || tracking.DeliveryTime || '',
      receiverName: tracking.ReceiverName || '',
      expectedDeliveryDate: tracking.ExpectedDeliveryDate || '',
      podAvailable: tracking.PODImage === 'Yes',
      remark: tracking.Remark || ''
    },
    events,
    dimensions: Array.isArray(resObj.Dimensions) ? resObj.Dimensions : [],
    performa: Array.isArray(resObj.Performa) ? resObj.Performa : [],
    currentStatus: statusString,
    currentStage,
    apiLog: {
      success: true,
      vendorName,
      vendorCode,
      endpoint: trackingUrl,
      httpStatus: response.status,
      latencyMs,
      timestamp: new Date().toISOString(),
      awb: String(awb).trim(),
      eventsCount: events.length,
      status: statusString,
      message: `Live tracking synced from ${vendorName} API (${events.length} events, ${latencyMs}ms)`
    }
  }
}

// ─── FlySwift / Trackmate / Bhabani / ACX / Sairaj (ITDServices Platform) ────
async function trackTrackmateVendor(awb, config, defaultVendorName = 'Courier Partner') {
  const creds = parseCredentials(config?.auth_credentials)
  const code = (config?.vendor_code || '').toLowerCase().trim()
  const nameLower = (config?.name || '').toLowerCase().trim()

  // Dynamic defaults based on vendor platform
  let defaultCompanyId = '1032'
  let defaultCustomerCode = '1032'
  if (code.includes('sairaj') || nameLower.includes('sairaj')) {
    defaultCompanyId = '144'
    defaultCustomerCode = '1447'
  } else if (code.includes('acx') || nameLower.includes('acx')) {
    defaultCompanyId = '60'
    defaultCustomerCode = 'A0967'
  } else if (code.includes('imperial') || nameLower.includes('imperial')) {
    defaultCompanyId = '27'
    defaultCustomerCode = 'P007'
  } else if (code.includes('bhabani') || code.includes('bhavani') || nameLower.includes('bhabani')) {
    defaultCompanyId = '913'
    defaultCustomerCode = 'T001'
  }

  const apiCompanyId = creds.api_company_id || creds.company_id || creds.company_code || defaultCompanyId
  let customerCode = creds.customer_code || creds.accode || creds.acc_code || creds.customer_id || defaultCustomerCode
  if ((code.includes('sairaj') || nameLower.includes('sairaj')) && (!customerCode || customerCode === 'T001' || customerCode === '1032')) {
    customerCode = '1447'
  }
  if ((code.includes('acx') || nameLower.includes('acx')) && (!customerCode || customerCode === 'A0872' || customerCode === '879' || customerCode === '1032')) {
    customerCode = 'A0967'
  }
  if ((code.includes('imperial') || nameLower.includes('imperial')) && (!customerCode || customerCode === '66' || customerCode === '1032')) {
    customerCode = 'P007'
  }

  // Determine host dynamically from config tracking_api_url, auth_url, or shipment_api_url
  let host = 'admin.flyswift.net'
  if (code.includes('imperial') || nameLower.includes('imperial')) {
    host = 'admin.imperial-india.net'
  } else if (code.includes('acx') || nameLower.includes('acx')) {
    host = 'online.acxintl.in'
  } else if (config?.tracking_api_url) {
    try {
      const urlStr = config.tracking_api_url.startsWith('http') ? config.tracking_api_url : `https://${config.tracking_api_url}`
      host = new URL(urlStr).host
    } catch {}
  } else if (config?.auth_url) {
    try {
      const urlStr = config.auth_url.startsWith('http') ? config.auth_url : `https://${config.auth_url}`
      host = new URL(urlStr).host
    } catch {}
  } else if (config?.shipment_api_url) {
    try {
      const urlStr = config.shipment_api_url.startsWith('http') ? config.shipment_api_url : `https://${config.shipment_api_url}`
      host = new URL(urlStr).host
    } catch {}
  }

  // Ensure Sairaj uses the admin. subdomain for tracking API
  if (host.includes('sairaj') && !host.startsWith('admin.')) {
    host = `admin.${host}`
  }
  // Ensure Imperial tracking uses admin.imperial-india.net
  if (host.includes('imperial-india.net')) {
    host = 'admin.imperial-india.net'
  }
  // Ensure ACX tracking uses online.acxintl.in
  if (host.includes('acxintl.in')) {
    host = 'online.acxintl.in'
  }

  const vendorDisplayName = config?.name || (code.includes('sairaj') ? 'Sairaj International' : (code.includes('acx') ? 'ACX International' : (code.includes('imperial') ? 'Imperial India' : defaultVendorName))) || 'Courier Partner'
  const cleanAwb = String(awb).trim()

  const isVayu = isVayuVendor(config)
  const isAccountTrackmate = isAccountTrackmateVendor(config)
  const accountScopedTracking = isVayu || isAccountTrackmate
  let trackingUrl
  if (isVayu) {
    trackingUrl = vayuTrackingUrl(cleanAwb, config, creds)
  } else if (isAccountTrackmate) {
    trackingUrl = accountTrackmateTrackingUrl(cleanAwb, config, creds)
  } else if (config?.tracking_api_url && config.tracking_api_url.trim() !== '') {
    let configuredUrl = config.tracking_api_url.trim()
    if (!configuredUrl.startsWith('http://') && !configuredUrl.startsWith('https://')) {
      configuredUrl = host.includes('sairaj') ? `http://${configuredUrl}` : `https://${configuredUrl}`
    }
    if (code.includes('sairaj') || nameLower.includes('sairaj')) {
      configuredUrl = configuredUrl.replace(/customer_code=T001/gi, 'customer_code=1447').replace(/customer_code=1032/gi, 'customer_code=1447')
      if (configuredUrl.startsWith('https://admin.sairajinternational.online')) {
        configuredUrl = configuredUrl.replace('https://', 'http://')
      }
    }
    if (code.includes('acx') || nameLower.includes('acx')) {
      configuredUrl = configuredUrl
        .replace(/admin\.acxintl\.in/gi, 'online.acxintl.in')
        .replace(/api_company_id=5/gi, 'api_company_id=60')
        .replace(/customer_code=A0872/gi, 'customer_code=A0967')
        .replace(/customer_code=879/gi, 'customer_code=A0967')
    }
    if (code.includes('imperial') || nameLower.includes('imperial')) {
      configuredUrl = configuredUrl
        .replace(/online\.imperial-india\.net/gi, 'admin.imperial-india.net')
        .replace(/customer_code=66/gi, 'customer_code=P007')
    }

    if (configuredUrl.includes('{tracking_no}') || configuredUrl.includes('{awb}')) {
      trackingUrl = configuredUrl
        .replace('{tracking_no}', encodeURIComponent(cleanAwb))
        .replace('{awb}', encodeURIComponent(cleanAwb))
        .replace('{api_company_id}', encodeURIComponent(apiCompanyId))
        .replace('{customer_code}', encodeURIComponent(customerCode))
    } else {
      try {
        const u = new URL(configuredUrl)
        u.searchParams.set('tracking_no', cleanAwb)
        if (!u.searchParams.get('api_company_id') && apiCompanyId) {
          u.searchParams.set('api_company_id', apiCompanyId)
        }
        if (customerCode) {
          u.searchParams.set('customer_code', customerCode)
        }
        trackingUrl = u.toString()
      } catch {
        const sep = configuredUrl.includes('?') ? '&' : '?'
        trackingUrl = `${configuredUrl}${sep}api_company_id=${apiCompanyId}&customer_code=${customerCode}&tracking_no=${encodeURIComponent(cleanAwb)}`
      }
    }
  } else {
    const protocol = host.includes('sairaj') ? 'http' : 'https'
    trackingUrl = `${protocol}://${host}/api/tracking_api/get_tracking_data?api_company_id=${apiCompanyId}&customer_code=${customerCode}&tracking_no=${encodeURIComponent(cleanAwb)}`
  }

  const startTime = Date.now()
  const response = await fetch(trackingUrl, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    ...(accountScopedTracking && { redirect: 'error', signal: AbortSignal.timeout(5000) })
  })

  const latencyMs = Date.now() - startTime

  if (!response.ok) {
    throw new Error(`${vendorDisplayName} tracking API returned status ${response.status}`)
  }

  let rawText = await response.text()
  rawText = rawText.trim()
  if (!accountScopedTracking && rawText.startsWith('"') && rawText.endsWith('"')) {
    rawText = rawText.slice(1, -1)
  }

  let data = {}
  try {
    data = JSON.parse(rawText)
    if (accountScopedTracking && typeof data === 'string') data = JSON.parse(data)
  } catch (e) {
    throw new Error(`${vendorDisplayName} tracking returned invalid JSON response`)
  }

  if (Array.isArray(data)) {
    data = data[0] || {}
  }

  if (accountScopedTracking && (!data || data.success === false || data.data?.success === false)) {
    throw new Error(`${vendorDisplayName} returned no tracking data`)
  }

  // Handle explicit error responses from ITD Services (e.g. [{"errors":true,"tracking_no":"Customer not found"}])
  if (data.errors === true || (typeof data.errors === 'string' && data.errors) || data.status === false || data.status === 'error') {
    const errMsg = data.tracking_no || data.message || (typeof data.errors === 'string' ? data.errors : '') || 'Vendor tracking returned error'
    throw new Error(`${vendorDisplayName}: ${errMsg}`)
  }

  const trackingData = data.data || data
  const shipment = trackingData.shipment || trackingData.docket || trackingData || {}

  // Parse docket_info array into key-value map
  const infoMap = {}
  if (Array.isArray(trackingData.docket_info)) {
    trackingData.docket_info.forEach(row => {
      if (Array.isArray(row) && row.length >= 2) {
        const k = String(row[0]).trim()
        const v = String(row[1]).trim()
        infoMap[k] = v
      }
    })
  }

  // Parse events (docket_events or tracking_history)
  let rawEvents = trackingData.docket_events || trackingData.tracking_history || trackingData.events || trackingData.tracking || shipment.tracking_history || []
  if (!Array.isArray(rawEvents) && typeof rawEvents === 'object' && rawEvents !== null) {
    rawEvents = Object.values(rawEvents)
  }

  const events = (Array.isArray(rawEvents) ? rawEvents : []).map(ev => {
    let evDate = ''
    let evTime = ''
    if (ev.event_at) {
      const [date = '', time = ''] = ev.event_at.split(accountScopedTracking ? /[T ]/ : ' ')
      evDate = date
      evTime = accountScopedTracking ? (time.match(/^\d{1,2}:\d{2}(?::\d{2})?/)?.[0] || '') : time
    } else {
      evDate = ev.date || ev.event_date || ev.created_at || ''
      evTime = ev.time || ev.event_time || ''
    }
    const location = ev.event_location || ev.add_city || ev.add_state_or_province_code || ev.add_country_code || (infoMap['Origin Hub'] ? `${infoMap['Origin Hub']} Hub` : '') || ''
    return {
      date: evDate,
      time: evTime,
      location: location,
      status: ev.event_description || ev.status || ev.event || ev.event_state || 'Event Recorded',
      rawDate: ev.event_at || evDate,
      rawTime: evTime
    }
  })

  if (accountScopedTracking && events.length === 0 && !infoMap['Status'] && !shipment.status) {
    throw new Error(`${vendorDisplayName} returned no tracking events or status`)
  }

  // Extract forwarding_no (Carrier AWB 2 e.g. UPS / FedEx / DHL)
  let fwdFromInfoMap = ''
  let carrierFromInfoMap = ''
  for (const [k, v] of Object.entries(infoMap)) {
    const kLow = k.toLowerCase().trim()
    if (/forwarding.*no|forwarding.*awb|carrier.*no|fwd.*no|vendor.*awb.*2|secondary.*awb/i.test(kLow) && v) {
      fwdFromInfoMap = String(v).trim()
    }
    if (/forwarding.*carrier|forwarding.*vendor|carrier.*name|vendor.*name.*2|secondary.*carrier/i.test(kLow) && v) {
      carrierFromInfoMap = String(v).trim()
    }
  }

  let secondaryAwb = trackingData.forwarding_no || trackingData.forwording_no || trackingData.forwarding_awb || trackingData.secondary_awb || fwdFromInfoMap || shipment.vendor_awb_2 || shipment.awb_2 || shipment.secondary_awb || shipment.forwarding_no || ''
  secondaryAwb = String(secondaryAwb).trim()

  const primaryAwb = String(trackingData.tracking_no || shipment.tracking_no || shipment.docket_no || cleanAwb).trim()
  const primaryVendorAwb = String(shipment.vendor_awb_number || shipment.vendor_awb || shipment.vendor_awb_no || cleanAwb).trim()

  // Ensure secondaryAwb is NOT equal to primary AWB or primary vendor AWB
  if (secondaryAwb === primaryAwb || secondaryAwb === primaryVendorAwb || secondaryAwb === cleanAwb || secondaryAwb === '0' || secondaryAwb === 'null' || secondaryAwb === 'undefined' || secondaryAwb === 'None' || secondaryAwb === '-' || secondaryAwb === '—') {
    secondaryAwb = ''
  }

  const serviceName = infoMap['Service Name'] || shipment.service_name || shipment.service_type || ''

  // Determine secondary carrier
  let secondaryCarrier = carrierFromInfoMap || trackingData.forwarding_carrier || trackingData.secondary_carrier || ''
  const serviceUpper = (serviceName + ' ' + (shipment.carrier || '')).toUpperCase()
  if (secondaryAwb.startsWith('1Z') || serviceUpper.includes('UPS')) {
    secondaryCarrier = 'UPS'
  } else if (/^[0-9]{12}$/.test(secondaryAwb) || serviceUpper.includes('FEDEX') || serviceUpper.includes('FDX')) {
    secondaryCarrier = 'FEDEX'
  } else if (/^[0-9]{10}$/.test(secondaryAwb) || serviceUpper.includes('DHL')) {
    secondaryCarrier = 'DHL'
  } else if (serviceUpper.includes('ARAMEX')) {
    secondaryCarrier = 'Aramex'
  } else if (!secondaryCarrier) {
    secondaryCarrier = shipment.secondary_carrier || shipment.carrier || (serviceName ? serviceName.split(' ')[0] : (secondaryAwb ? 'Forwarded Vendor' : ''))
  }

  // Determine current status & stage accurately across all timeline events and infoMap
  const { currentStage, currentStatus: statusString } = determineCurrentStageAndStatus(events, infoMap['Status'] || shipment.status || '')

  const originCity = infoMap['Shipper City'] || (infoMap['Origin Hub'] ? `${infoMap['Origin Hub']} Hub` : '') || infoMap['Origin'] || shipment.origin || ''
  const destCity = infoMap['Consignee City'] ? `${infoMap['Consignee City']}${infoMap['Consignee State'] ? ', ' + infoMap['Consignee State'] : ''}` : (infoMap['Destination'] || shipment.destination || '')

  return {
    vendor: vendorDisplayName,
    vendorCode: (config?.vendor_code || 'flyswift').toLowerCase(),
    shipmentInfo: {
      awbNo: trackingData.tracking_no || shipment.tracking_no || shipment.docket_no || cleanAwb,
      vendorAwbNo: secondaryAwb,
      forwardingNumbers: collectForwardingNumbers([trackingData, shipment, infoMap], [primaryAwb, primaryVendorAwb, cleanAwb]),
      secondaryCarrier: secondaryCarrier,
      bookingDate: infoMap['Booking Date'] || shipment.booking_date || shipment.created_at || '',
      origin: originCity,
      originCountry: infoMap['Shipper Country'] || infoMap['Origin'] || 'INDIA',
      destination: destCity,
      destinationCountry: infoMap['Consignee Country'] || infoMap['Destination'] || '',
      consignee: infoMap['Consignee Name'] || infoMap['Consignee Company'] || shipment.consignee_name || shipment.receiver_name || '',
      shipperName: infoMap['Shipper Name'] || infoMap['Shipper Company'] || shipment.shipper_name || shipment.sender_name || '',
      vendorName: vendorDisplayName,
      serviceName: serviceName,
      weight: trackingData.chargeable_weight || shipment.weight || shipment.actual_weight || '',
      refNo: trackingData.reference_no || shipment.reference_no || shipment.ref_no || '',
      deliveryDate: infoMap['Delivery Date and Time'] || shipment.delivery_date || '',
      deliveryTime: shipment.delivery_time || '',
      receiverName: infoMap['Receiver Name'] || shipment.receiver_name || '',
      expectedDeliveryDate: trackingData.expected_datetime || shipment.expected_delivery_date || shipment.edd || '',
      podAvailable: Boolean(trackingData.pod_image || trackingData.pod_signature),
      remark: infoMap['Delivery Remark'] || infoMap['Reason For Status'] || shipment.remark || ''
    },
    events,
    dimensions: Array.isArray(trackingData.dimensions) ? trackingData.dimensions : (Array.isArray(shipment.dimensions) ? shipment.dimensions : []),
    currentStatus: statusString,
    currentStage,
    apiLog: {
      success: true,
      vendorName: vendorDisplayName,
      vendorCode: (config?.vendor_code || '').toLowerCase(),
      endpoint: accountScopedTracking ? trackingUrl.origin + trackingUrl.pathname : trackingUrl,
      httpStatus: response.status,
      latencyMs,
      timestamp: new Date().toISOString(),
      awb: cleanAwb,
      eventsCount: events.length,
      status: statusString,
      message: `Live tracking synced from ${vendorDisplayName} API (${events.length} events, ${latencyMs}ms)`
    }
  }
}

// ─── Dynamic Tracker Resolver ───────────────────────────────────────
function resolveTracker(config, vendorCode = '') {
  if (isPaceVendor(config, vendorCode)) return trackPacific

  const code = (vendorCode || config?.vendor_code || '').toLowerCase().trim()
  const name = (config?.name || '').toLowerCase()
  const trackingUrl = (config?.tracking_api_url || '').toLowerCase()
  const authUrl = (config?.auth_url || '').toLowerCase()

  // Pacific Express & Atlantic Courier (eShip platform)
  if (
    code.includes('pacific') || name.includes('pacific') || trackingUrl.includes('pacificexp') || authUrl.includes('pacificexp') ||
    code.includes('atlantic') || name.includes('atlantic') || trackingUrl.includes('atlanticcourier') || authUrl.includes('atlanticcourier')
  ) {
    return trackPacific
  }

  // All ITDServices / FlySwift / Trackmate / ACX / Bhabani / Bhavani / etc.
  return trackTrackmateVendor
}

// ═══════════════════════════════════════════════════════════════════
// Existing searchTracking (DB-only lookup)
// ═══════════════════════════════════════════════════════════════════
export const searchTracking = async (req, res) => {
  try {
    const { tracking_number } = req.query

    if (!tracking_number) {
      return res.status(400).json({
        success: false,
        message: 'Tracking number is required'
      })
    }

    const rows = await query(
      `SELECT s.*,
        JSON_OBJECT(
          'id', snd.id, 'name', snd.name, 'phone', snd.phone, 'email', snd.email,
          'address', snd.address, 'city', snd.city, 'state', snd.state, 'pincode', snd.pincode
        ) as senders,
        JSON_OBJECT(
          'id', rcv.id, 'name', rcv.name, 'phone', rcv.phone, 'email', rcv.email,
          'address', rcv.address, 'city', rcv.city, 'state', rcv.state, 'pincode', rcv.pincode
        ) as receivers,
        JSON_OBJECT(
          'id', cp.id, 'name', cp.name, 'code', cp.code, 'tracking_url', cp.tracking_url
        ) as courier_providers
       FROM shipments s
       LEFT JOIN senders snd ON s.sender_id = snd.id
       LEFT JOIN receivers rcv ON s.receiver_id = rcv.id
       LEFT JOIN courier_providers cp ON s.courier_provider_id = cp.id
       WHERE s.tracking_number = ? 
          OR s.vendor_awb_number = ? 
          OR s.order_id = ? 
          OR s.invoice_no = ?
       LIMIT 1`,
      [tracking_number, tracking_number, tracking_number, tracking_number]
    )

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Shipment not found'
      })
    }

    const { senders, receivers, courier_providers, ...shipment } = rows[0]

    let events = await query(
      'SELECT * FROM tracking_events WHERE shipment_id = ? ORDER BY event_time DESC',
      [shipment.id]
    )

    const hasBooked = events.some(e => /booked/i.test(e.status || ''))
    const isPushed = shipment.vendor_push_status === 'success' || shipment.is_locked == 1 || (shipment.vendor_awb_number && shipment.vendor_awb_number !== shipment.tracking_number)
    const hasManifest = events.some(e => /manifest|dispatch/i.test(e.status || ''))

    const originCity = senders?.city || shipment.sender_city || 'SURAT'
    const addedEvents = []

    if (!hasBooked) {
      addedEvents.push({
        id: 'auto-booked',
        shipment_id: shipment.id,
        status: 'Shipment Booked & Order Created',
        description: 'Shipment booked & order created',
        location: `${originCity}, INDIA (PRINCE EXPRESS)`,
        event_time: shipment.booking_date || shipment.created_at || new Date()
      })
    }

    if (isPushed && !hasManifest) {
      addedEvents.push({
        id: 'auto-manifest',
        shipment_id: shipment.id,
        status: 'Shipment Manifested & Dispatched from Origin Hub',
        description: `Shipment Manifested & Dispatched from Origin Hub${shipment.vendor_awb_number ? ' | Vendor AWB: ' + shipment.vendor_awb_number : ''}`,
        location: `${originCity}, INDIA (PRINCE EXPRESS HUB)`,
        event_time: shipment.pushed_at || shipment.last_push_at || new Date()
      })
    }

    if (addedEvents.length > 0) {
      events = [...events, ...addedEvents]
      events.sort((a, b) => new Date(b.event_time) - new Date(a.event_time))
    }

    return res.json({
      success: true,
      shipment: {
        ...shipment,
        senders: senders?.id ? senders : null,
        receivers: receivers?.id ? receivers : null,
        courier_providers: courier_providers?.id ? courier_providers : null,
        tracking_events: events
      }
    })
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    })
  }
}

// ═══════════════════════════════════════════════════════════════════
// NEW: Live tracking via vendor APIs
// ═══════════════════════════════════════════════════════════════════
export const liveTrack = async (req, res) => {
  try {
    const { awb, vendor_code } = req.query
    const includeForwarding = req.route?.path === '/live-details' && Boolean(req.user?.id)
    const sendTracking = (result, sameVendor = true) => {
      const { forwardingNumbers, ...shipmentInfo } = result.shipmentInfo || {}
      if (includeForwarding && sameVendor) {
        res.set('Cache-Control', 'private, no-store')
        shipmentInfo.forwardingNumbers = forwardingNumbers || []
      }
      return res.json({ success: true, tracking: { ...result, shipmentInfo } })
    }

    if (!awb) {
      return res.status(400).json({
        success: false,
        message: 'AWB number is required'
      })
    }

    const searchStr = String(awb).trim()
    const selectedCode = String(vendor_code || '').trim().toLowerCase()
    const accountTrackmateSelected = isAccountTrackmateVendor(null, selectedCode)
    if (isPaceVendor(null, vendor_code)) {
      const [paceConfig] = await query(
        `SELECT * FROM vendor_api_configs WHERE LOWER(vendor_code) = 'pace' AND is_active = TRUE LIMIT 1`
      )
      if (!paceConfig) {
        return res.status(404).json({ success: false, message: 'Pace tracking is not active.' })
      }

      try {
        const tracking = await trackPacific(searchStr, paceConfig)
        if (tracking.events.length || tracking.shipmentInfo.awbNo) {
          return sendTracking(tracking)
        }
      } catch (error) {
        return res.status(502).json({ success: false, message: error.message })
      }
      return res.status(404).json({ success: false, message: 'Pace returned no tracking data.' })
    }

    let vendorAwbToTrack = searchStr
    let matchedShipment = null
    let vendorCode = accountTrackmateSelected ? selectedCode : (vendor_code || '')
    let config = null

    // ── 1. Search database for matching shipment by our AWB, Order ID, Invoice, or Vendor AWB ──
    const shipments = await query(
      `SELECT s.*, 
              cp.code as provider_code, cp.name as provider_name,
              vac.vendor_code as vac_vendor_code, vac.id as vac_config_id,
              vac.auth_credentials as vac_credentials
       FROM shipments s
       LEFT JOIN courier_providers cp ON s.courier_provider_id = cp.id
       LEFT JOIN vendor_api_configs vac ON s.vendor_config_id = vac.id
       WHERE (s.tracking_number = ?
          OR s.vendor_awb_number = ? 
          OR s.order_id = ? 
          OR s.order_reference = ?
          OR s.invoice_no = ?)
       ${accountTrackmateSelected ? 'AND LOWER(COALESCE(vac.vendor_code, s.vendor_code)) = ?' : ''}
       LIMIT 1`,
      [searchStr, searchStr, searchStr, searchStr, searchStr, ...(accountTrackmateSelected ? [selectedCode] : [])]
    )

    if (shipments.length > 0) {
      matchedShipment = shipments[0]
      // Use vendor_awb_number if available; fallback to tracking_number or user searchStr
      vendorAwbToTrack = matchedShipment.vendor_awb_number && matchedShipment.vendor_awb_number.trim() !== ''
        ? matchedShipment.vendor_awb_number.trim()
        : (matchedShipment.tracking_number || searchStr)

      // Resolve vendor code from shipment
      if (!vendorCode) {
        vendorCode = matchedShipment.vac_vendor_code || matchedShipment.vendor_code || matchedShipment.provider_code || ''
      }

      // If vendor_config_id is directly linked
      if (matchedShipment.vendor_config_id) {
        const configRows = await query(
          `SELECT * FROM vendor_api_configs WHERE id = ? AND is_active = TRUE LIMIT 1`,
          [matchedShipment.vendor_config_id]
        )
        if (configRows.length > 0) {
          config = configRows[0]
        }
      }

      // Populate push date from tracking_events for accurate dispatch date
      try {
        const pushEv = await query(
          "SELECT event_time FROM tracking_events WHERE shipment_id = ? AND status LIKE '%Manifested%' ORDER BY id DESC LIMIT 1",
          [matchedShipment.id]
        )
        if (pushEv.length > 0 && pushEv[0].event_time) {
          matchedShipment.pushed_at = pushEv[0].event_time
        }
      } catch {}
    }

    // ── 2. If no shipment found yet, check booking_requests ──
    if (!matchedShipment && !accountTrackmateSelected) {
      const requests = await query(
        `SELECT br.*, s.vendor_awb_number as ship_vendor_awb, s.vendor_config_id, s.vendor_code as ship_vendor_code
         FROM booking_requests br
         LEFT JOIN shipments s ON br.shipment_id = s.id
         WHERE br.request_awb = ? OR br.tracking_number = ?
         LIMIT 1`,
        [searchStr, searchStr]
      )

      if (requests.length > 0) {
        const reqRow = requests[0]
        vendorAwbToTrack = reqRow.ship_vendor_awb || reqRow.tracking_number || searchStr
        if (!vendorCode && reqRow.ship_vendor_code) {
          vendorCode = reqRow.ship_vendor_code
        }
        if (reqRow.vendor_config_id) {
          const configRows = await query(
            `SELECT * FROM vendor_api_configs WHERE id = ? AND is_active = TRUE LIMIT 1`,
            [reqRow.vendor_config_id]
          )
          if (configRows.length > 0) config = configRows[0]
        }
      }
    }

    // ── 3. If explicit vendorCode is known but config not loaded ──
    if (!config && vendorCode) {
      const configs = await query(
        `SELECT * FROM vendor_api_configs WHERE LOWER(vendor_code) = ? AND is_active = TRUE LIMIT 1`,
        [vendorCode.toLowerCase()]
      )
      if (configs.length > 0) {
        config = configs[0]
      }
    }

    // Helper to persist updated vendor AWB 2, status, and events back to DB
    const persistShipmentTrackingUpdates = async (trackResult) => {
      if (!matchedShipment) return
      try {
        const updates = []
        const vals = []
        const accountScoped = isVayuVendor(null, trackResult.vendorCode) || isAccountTrackmateVendor(null, trackResult.vendorCode)
        const vAwb = String(trackResult.shipmentInfo?.vendorAwbNo || '').trim()
        if (vAwb && vAwb !== '0' && vAwb !== 'null' && vAwb !== 'undefined' && vAwb !== '0.00' && vAwb !== 'None' && vAwb !== '-' && vAwb !== '—') {
          if (!accountScoped && (!matchedShipment.vendor_awb_number || matchedShipment.vendor_awb_number === matchedShipment.tracking_number)) {
            updates.push('vendor_awb_number = ?')
            vals.push(vAwb)
          } else if (vAwb !== matchedShipment.vendor_awb_number && vAwb !== matchedShipment.tracking_number) {
            updates.push('vendor_awb_number_2 = ?, forwarding_no = ?')
            vals.push(vAwb, vAwb)
          }
        }
        if (trackResult.shipmentInfo?.secondaryCarrier && trackResult.shipmentInfo.secondaryCarrier !== 'Carrier') {
          updates.push('secondary_carrier = ?')
          vals.push(trackResult.shipmentInfo.secondaryCarrier)
        }
        if (trackResult.currentStage === 'delivered' && matchedShipment.status !== 'delivered') {
          updates.push('status = ?')
          vals.push('delivered')
        } else if ((trackResult.currentStage === 'in_transit' || trackResult.currentStage === 'picked_up' || trackResult.currentStage === 'out_for_delivery' || (trackResult.events && trackResult.events.length > 0)) && matchedShipment.status !== 'in_transit' && matchedShipment.status !== 'delivered' && matchedShipment.status !== 'cancelled') {
          updates.push('status = ?')
          vals.push('in_transit')
        }
        if (updates.length > 0) {
          vals.push(matchedShipment.id)
          await query(`UPDATE shipments SET ${updates.join(', ')} WHERE id = ?`, vals)
        }

        // Sync live events into tracking_events table if events exist
        if (Array.isArray(trackResult.events) && trackResult.events.length > 0) {
          for (const ev of trackResult.events) {
            const evStatus = ev.status || 'Event recorded'
            const evLocation = ev.location || ''
            const evDate = (accountScoped ? ev.date : ev.rawDate || ev.date) || new Date().toISOString().split('T')[0]
            const evTime = ev.rawTime || ev.time || '00:00:00'
            const combinedTime = `${evDate} ${evTime}`.trim()

            const existing = await query(
              `SELECT id FROM tracking_events WHERE shipment_id = ? AND status = ? AND location = ? LIMIT 1`,
              [matchedShipment.id, evStatus, evLocation]
            )
            if (existing.length === 0) {
              await query(
                `INSERT INTO tracking_events (shipment_id, status, location, event_time, description) VALUES (?, ?, ?, ?, ?)`,
                [matchedShipment.id, evStatus, evLocation, combinedTime, evStatus]
              )
            }
          }
        }
      } catch (err) {
        console.error('Failed to sync live tracking updates to DB:', err.message)
      }
    }

// Helper to attach Prince Express origin & manifest events
function attachCompanyOriginEvents(result, matchedShipment) {
  if (!result) return
  const accountScoped = isVayuVendor(null, result.vendorCode) || isAccountTrackmateVendor(null, result.vendorCode)
  if (accountScoped && !matchedShipment) return

  const originCity = (matchedShipment?.s_city || matchedShipment?.sender_city || matchedShipment?.origin || result.shipmentInfo?.origin || 'SURAT').toUpperCase()
  const originCountry = (matchedShipment?.s_country || matchedShipment?.sender_country || result.shipmentInfo?.originCountry || 'INDIA').toUpperCase()

  // Original draft / booking date
  let bookedDateStr = ''
  let bookedTimeStr = '10:00 AM'
  const bDate = matchedShipment?.created_at || matchedShipment?.booking_date || result.shipmentInfo?.bookingDate
  if (bDate) {
    const d = new Date(bDate)
    if (!isNaN(d.getTime())) {
      bookedDateStr = d.toLocaleDateString('en-GB') // dd/mm/yyyy
      bookedTimeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } else {
      bookedDateStr = String(bDate).split('T')[0]
    }
  } else {
    bookedDateStr = new Date().toLocaleDateString('en-GB')
  }

  // Check if shipment is pushed to vendor API or still in draft
  const isApiPushed = Boolean(
    matchedShipment?.vendor_push_status === 'success' ||
    matchedShipment?.is_locked == 1 ||
    matchedShipment?.is_locked === true ||
    (matchedShipment?.vendor_awb_number && String(matchedShipment.vendor_awb_number).trim() !== '' && matchedShipment.vendor_awb_number !== matchedShipment.tracking_number) ||
    (result.vendor && result.vendor !== 'Prince Express' && result.vendorCode !== 'prince')
  )

  // Dispatch / Push Date
  // If shipment was drafted for many days and pushed later, the push date is the dispatch date
  let dispatchDateStr = ''
  let dispatchTimeStr = '11:15 AM'
  const pDate = matchedShipment?.pushed_at || matchedShipment?.last_push_at || (matchedShipment?.vendor_push_status === 'success' ? matchedShipment?.updated_at : null)
  if (pDate) {
    const pd = new Date(pDate)
    if (!isNaN(pd.getTime())) {
      dispatchDateStr = pd.toLocaleDateString('en-GB')
      dispatchTimeStr = pd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } else {
      dispatchDateStr = String(pDate).split('T')[0]
    }
  } else {
    dispatchDateStr = new Date().toLocaleDateString('en-GB')
  }

  let currentEvents = Array.isArray(result.events) ? result.events.slice() : []

  // ── Filter out vendor generic placeholder events ──
  const vendorPlaceholderPatterns = [
    'information received',
    'data received',
    'info received',
    'order created',
    'record created',
    'shipment created',
    'booking received',
    'manifest received',
    'shipment booked',
  ]

  currentEvents = currentEvents.filter(e => {
    const st = (e.status || '').toLowerCase().trim()
    const loc = (e.location || '').toLowerCase().trim()
    // Keep events from PRINCE EXPRESS
    if (loc.includes('prince express')) return true
    // Remove vendor placeholder events
    for (const pattern of vendorPlaceholderPatterns) {
      if (st.includes(pattern)) return false
    }
    return true
  })

  // If in draft, ensure manifest event is NOT present
  let filteredEvents = currentEvents
  if (!isApiPushed) {
    filteredEvents = currentEvents.filter(e => {
      const st = (e.status || '').toLowerCase()
      return !st.includes('manifested') && !st.includes('dispatched from origin')
    })
  }

  // Remove any existing duplicates of our company events
  filteredEvents = filteredEvents.filter(e => {
    const st = (e.status || '').toLowerCase().trim()
    if (st.includes('shipment booked & order created')) return false
    if (st.includes('manifested & dispatched from origin')) return false
    return true
  })

  const companyEvents = []

  if (isApiPushed) {
    // Both entries are ours:
    // 1. Shipment Manifested & Dispatched from Origin Hub (push date)
    companyEvents.push({
      date: dispatchDateStr,
      time: dispatchTimeStr,
      location: `${originCity}, ${originCountry} (PRINCE EXPRESS HUB)`,
      status: 'Shipment Manifested & Dispatched from Origin Hub',
      rawDate: dispatchDateStr,
      rawTime: dispatchTimeStr
    })
    // 2. Shipment Booked & Order Created (original draft date)
    companyEvents.push({
      date: bookedDateStr,
      time: bookedTimeStr,
      location: `${originCity}, ${originCountry} (PRINCE EXPRESS)`,
      status: 'Shipment Booked & Order Created',
      rawDate: bookedDateStr,
      rawTime: bookedTimeStr
    })
  } else {
    // Draft: ONLY show "Shipment Booked & Order Created"
    companyEvents.push({
      date: bookedDateStr,
      time: bookedTimeStr,
      location: `${originCity}, ${originCountry} (PRINCE EXPRESS)`,
      status: 'Shipment Booked & Order Created',
      rawDate: bookedDateStr,
      rawTime: bookedTimeStr
    })
  }

  result.events = [...filteredEvents, ...companyEvents]

  // Chronological sort: newest event on top (so delayed push date sorts to top)
  result.events.sort((a, b) => {
    const order = newestTrackingEventFirst(a, b)
    if (order !== 0) return order
    const isManifestA = /manifest|dispatch/i.test(a.status || a.activity || '')
    const isManifestB = /manifest|dispatch/i.test(b.status || b.activity || '')
    if (isManifestA && !isManifestB) return -1
    if (!isManifestA && isManifestB) return 1
    return 0
  })

  // Preserve the carrier status for account-scoped Trackmate vendors.
  if (!accountScoped && result.events.length > 0) {
    const topEvent = result.events[0]
    if (isApiPushed) {
      result.currentStatus = topEvent.status || topEvent.activity || 'Shipment Manifested & Dispatched from Origin Hub'
      result.currentStage = 'in_transit'
    } else {
      result.currentStatus = 'Shipment Booked & Order Created'
      result.currentStage = 'booked'
    }
  }
}

    // ── 4. Try tracking with matched config ──
    if (config) {
      const tracker = resolveTracker(config, vendorCode)
      try {
        const result = await tracker(vendorAwbToTrack, config)
        if (result && (result.events?.length > 0 || result.shipmentInfo?.awbNo)) {
          console.log(`[LIVE TRACK] Synced AWB "${vendorAwbToTrack}" via ${result.vendor} API (Status: ${result.currentStatus}, Events: ${result.events?.length || 0})`)
          if (matchedShipment) {
            await persistShipmentTrackingUpdates(result)
            result.internalShipment = {
              id: matchedShipment.id,
              ourAwb: matchedShipment.tracking_number,
              orderId: matchedShipment.order_id,
              invoiceNo: matchedShipment.invoice_no,
              vendorAwbNumber: result.shipmentInfo?.vendorAwbNo || matchedShipment.vendor_awb_number,
              invoice_items: matchedShipment.invoice_items,
              parcels: matchedShipment.parcels
            }
          }
          attachCompanyOriginEvents(result, matchedShipment)
          return sendTracking(result)
        }
      } catch (trackErr) {
        console.warn(`Direct tracker failed for AWB ${vendorAwbToTrack} on config ${config.name}:`, trackErr.message)
      }
    }

    // Account-scoped vendor APIs accept only explicitly selected or linked shipments.
    const allConfigs = isPaceVendor(config, vendorCode) || isVayuVendor(config, vendorCode) || isAccountTrackmateVendor(config, vendorCode) ? [] : await query(
      `SELECT * FROM vendor_api_configs WHERE is_active = TRUE ORDER BY created_at DESC`
    )

    for (const cfg of allConfigs) {
      if (isPaceVendor(cfg) || isVayuVendor(cfg) || isAccountTrackmateVendor(cfg)) continue
      const tracker = resolveTracker(cfg)

      // Try tracking with vendorAwbToTrack first, and searchStr as fallback
      const awbsToAttempt = [vendorAwbToTrack]
      if (searchStr !== vendorAwbToTrack) awbsToAttempt.push(searchStr)

      for (const targetAwb of awbsToAttempt) {
        try {
          const result = await tracker(targetAwb, cfg)
          if (result && (result.events?.length > 0 || result.shipmentInfo?.awbNo)) {
            console.log(`[LIVE TRACK] Fallback synced AWB "${targetAwb}" via ${result.vendor} API (Status: ${result.currentStatus}, Events: ${result.events?.length || 0})`)
            if (matchedShipment) {
              await persistShipmentTrackingUpdates(result)
              result.internalShipment = {
                id: matchedShipment.id,
                ourAwb: matchedShipment.tracking_number,
                orderId: matchedShipment.order_id,
                invoiceNo: matchedShipment.invoice_no,
                vendorAwbNumber: result.shipmentInfo?.vendorAwbNo || matchedShipment.vendor_awb_number,
                invoice_items: matchedShipment.invoice_items,
                parcels: matchedShipment.parcels
              }
            }
            attachCompanyOriginEvents(result, matchedShipment)
            return sendTracking(result, Boolean(config?.id && config.id === cfg.id))
          }
        } catch (err) {
          // Continue to next config
        }
      }
    }

    // ── 6. Fallback: If shipment exists in DB, return company origin events ──
    if (matchedShipment) {
      const vendorName = matchedShipment.vendor_name || 'Prince Express'
      const initialResult = {
        vendor: 'Prince Express',
        vendorCode: 'prince',
        shipmentInfo: {
          awbNo: matchedShipment.tracking_number || matchedShipment.order_id,
          vendorAwbNo: matchedShipment.vendor_awb_number || '',
          secondaryCarrier: matchedShipment.secondary_carrier || '',
          bookingDate: matchedShipment.created_at || matchedShipment.booking_date || '',
          origin: matchedShipment.s_city || matchedShipment.sender_city || 'SURAT',
          originCountry: matchedShipment.s_country || matchedShipment.sender_country || 'INDIA',
          destination: matchedShipment.r_city || matchedShipment.receiver_city || '',
          destinationCountry: matchedShipment.r_country || matchedShipment.receiver_country || '',
          consignee: matchedShipment.r_name || matchedShipment.receiver_name || '',
          shipperName: matchedShipment.s_name || matchedShipment.sender_name || '',
          vendorName: vendorName,
          serviceName: matchedShipment.service_type || 'Express',
          weight: matchedShipment.weight || '',
          refNo: matchedShipment.order_reference || '',
          deliveryDate: '',
          deliveryTime: '',
          receiverName: '',
          expectedDeliveryDate: '',
          podAvailable: false,
          remark: ''
        },
        events: [],
        dimensions: [],
        performa: [],
        currentStatus: (matchedShipment.vendor_push_status === 'success' || matchedShipment.is_locked == 1 || (matchedShipment.vendor_awb_number && matchedShipment.vendor_awb_number !== matchedShipment.tracking_number))
          ? 'Shipment Manifested & Dispatched from Origin Hub'
          : 'Shipment Booked & Order Created',
        currentStage: (matchedShipment.vendor_push_status === 'success' || matchedShipment.is_locked == 1 || (matchedShipment.vendor_awb_number && matchedShipment.vendor_awb_number !== matchedShipment.tracking_number))
          ? 'in_transit'
          : 'booked',
        internalShipment: {
          id: matchedShipment.id,
          ourAwb: matchedShipment.tracking_number,
          orderId: matchedShipment.order_id,
          invoiceNo: matchedShipment.invoice_no,
          vendorAwbNumber: matchedShipment.vendor_awb_number,
          invoice_items: matchedShipment.invoice_items,
          parcels: matchedShipment.parcels
        }
      }
      attachCompanyOriginEvents(initialResult, matchedShipment)
      return sendTracking(initialResult)
    }

    return res.status(404).json({
      success: false,
      message: `No live tracking information found for AWB "${searchStr}".`
    })

  } catch (error) {
    console.error('Live tracking error:', error)
    return res.status(500).json({
      success: false,
      message: error.message || 'Tracking lookup failed'
    })
  }
}

import mysql from 'mysql2/promise'
import dotenv from 'dotenv'
import { parseCredentials } from '../courierAdapters/PacificAdapter.js'
import { isVayuVendor } from '../courierAdapters/vayuTracking.js'

dotenv.config()

let remotePool = null

/**
 * Get or initialize the MySQL connection pool to the remote Hostinger database.
 * Uses strict timeouts and small pool size to guarantee non-blocking operations.
 */
function getRemotePool() {
  if (!remotePool) {
    const isEnabled = process.env.REMOTE_DB_ENABLED !== 'false'
    if (!isEnabled) {
      return null
    }

    const host = process.env.REMOTE_DB_HOST
    const port = parseInt(process.env.REMOTE_DB_PORT) || 3306
    const user = process.env.REMOTE_DB_USER
    const password = process.env.REMOTE_DB_PASSWORD
    const database = process.env.REMOTE_DB_NAME

    if (!host || !user || !password || !database) {
      throw new Error('Set REMOTE_DB_HOST, REMOTE_DB_USER, REMOTE_DB_PASSWORD and REMOTE_DB_NAME to connect to the WordPress database')
    }

    remotePool = mysql.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 0,
      connectTimeout: 8000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000
    })
  }
  return remotePool
}

/**
 * Helper to resolve 2-letter country code
 */
function resolveCountryCode(country) {
  if (!country) return 'IN'
  const c = String(country).trim().toUpperCase()
  if (c === 'INDIA' || c === 'IND' || c === 'IN') return 'IN'
  if (c === 'UNITED ARAB EMIRATES' || c === 'UAE' || c === 'AE') return 'AE'
  if (c === 'UNITED STATES' || c === 'USA' || c === 'US' || c === 'UNITED STATES OF AMERICA') return 'US'
  if (c === 'UNITED KINGDOM' || c === 'UK' || c === 'GB' || c === 'GREAT BRITAIN') return 'GB'
  if (c === 'CANADA' || c === 'CA') return 'CA'
  if (c === 'AUSTRALIA' || c === 'AU') return 'AU'
  if (c === 'FRANCE' || c === 'FR') return 'FR'
  if (c === 'GERMANY' || c === 'DE') return 'DE'
  if (c.length === 2) return c
  return c.slice(0, 10)
}

/**
 * Resolve full country name for DESTNAME display in remote ERP.
 * Maps both 2-letter ISO codes and full names to the canonical display name.
 */
function resolveCountryName(country) {
  if (!country) return 'INDIA'
  const c = String(country).trim().toUpperCase()

  const COUNTRY_MAP = {
    'IN': 'INDIA', 'IND': 'INDIA', 'INDIA': 'INDIA',
    'US': 'UNITED STATES', 'USA': 'UNITED STATES', 'UNITED STATES': 'UNITED STATES', 'UNITED STATES OF AMERICA': 'UNITED STATES',
    'AE': 'UNITED ARAB EMIRATES', 'UAE': 'UNITED ARAB EMIRATES', 'UNITED ARAB EMIRATES': 'UNITED ARAB EMIRATES',
    'GB': 'UNITED KINGDOM', 'UK': 'UNITED KINGDOM', 'UNITED KINGDOM': 'UNITED KINGDOM', 'GREAT BRITAIN': 'UNITED KINGDOM',
    'CA': 'CANADA', 'CANADA': 'CANADA',
    'AU': 'AUSTRALIA', 'AUSTRALIA': 'AUSTRALIA',
    'FR': 'FRANCE', 'FRANCE': 'FRANCE',
    'DE': 'GERMANY', 'GERMANY': 'GERMANY',
    'SA': 'SAUDI ARABIA', 'SAUDI ARABIA': 'SAUDI ARABIA',
    'SG': 'SINGAPORE', 'SINGAPORE': 'SINGAPORE',
    'MY': 'MALAYSIA', 'MALAYSIA': 'MALAYSIA',
    'NP': 'NEPAL', 'NEPAL': 'NEPAL',
    'BD': 'BANGLADESH', 'BANGLADESH': 'BANGLADESH',
    'LK': 'SRI LANKA', 'SRI LANKA': 'SRI LANKA',
    'CN': 'CHINA', 'CHINA': 'CHINA',
    'JP': 'JAPAN', 'JAPAN': 'JAPAN',
    'KR': 'SOUTH KOREA', 'SOUTH KOREA': 'SOUTH KOREA',
    'NZ': 'NEW ZEALAND', 'NEW ZEALAND': 'NEW ZEALAND',
    'ZA': 'SOUTH AFRICA', 'SOUTH AFRICA': 'SOUTH AFRICA',
    'NG': 'NIGERIA', 'NIGERIA': 'NIGERIA',
    'KE': 'KENYA', 'KENYA': 'KENYA',
    'QA': 'QATAR', 'QATAR': 'QATAR',
    'BH': 'BAHRAIN', 'BAHRAIN': 'BAHRAIN',
    'KW': 'KUWAIT', 'KUWAIT': 'KUWAIT',
    'OM': 'OMAN', 'OMAN': 'OMAN',
    'HK': 'HONG KONG', 'HONG KONG': 'HONG KONG',
    'TH': 'THAILAND', 'THAILAND': 'THAILAND',
    'PH': 'PHILIPPINES', 'PHILIPPINES': 'PHILIPPINES',
    'ID': 'INDONESIA', 'INDONESIA': 'INDONESIA',
    'IT': 'ITALY', 'ITALY': 'ITALY',
    'ES': 'SPAIN', 'SPAIN': 'SPAIN',
    'NL': 'NETHERLANDS', 'NETHERLANDS': 'NETHERLANDS',
    'SE': 'SWEDEN', 'SWEDEN': 'SWEDEN',
    'CH': 'SWITZERLAND', 'SWITZERLAND': 'SWITZERLAND',
    'BE': 'BELGIUM', 'BELGIUM': 'BELGIUM',
    'AT': 'AUSTRIA', 'AUSTRIA': 'AUSTRIA'
  }

  return COUNTRY_MAP[c] || c
}

/**
 * Safe date formatter ensuring YYYY-MM-DD string for MySQL DATE columns.
 */
function formatToYMD(val) {
  if (!val) return new Date().toISOString().split('T')[0]
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return new Date().toISOString().split('T')[0]
    return val.toISOString().split('T')[0]
  }
  const s = String(val).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10)
  }
  const parsed = new Date(s)
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0]
  }
  return new Date().toISOString().split('T')[0]
}

import { query } from '../config/db.js'

/**
 * Helper to resolve vendor code, name, service id, and auth details for remote ERP.
 * Matches vendor codes, names, or service codes (e.g. 1007, 1019, 1020, 1021, 1022, 1001, 1008).
 */
export function resolveVendorDetails(vendorCode, vendorName, serviceCode = null, authCredentials = null) {
  const code = (vendorCode || '').toLowerCase().trim()
  const name = (vendorName || '').toLowerCase().trim()
  const svcStr = (serviceCode !== undefined && serviceCode !== null) ? String(serviceCode).toLowerCase().trim() : ''
  const svcInt = parseInt(svcStr) || 0

  // Parse authCredentials if provided (string or object)
  let creds = {}
  if (authCredentials) {
    if (typeof authCredentials === 'string') {
      try { creds = JSON.parse(authCredentials) } catch {}
    } else if (typeof authCredentials === 'object') {
      creds = authCredentials
    }
  }

  // Helper to extract credentials by various key names
  const getCred = (...keys) => {
    for (const k of keys) {
      if (creds && creds[k]) return String(creds[k]).trim()
    }
    return ''
  }

  if (code === 'pace' || name.includes('pace group') || svcInt === 1008) {
    creds = parseCredentials(authCredentials)
    return {
      vendCode: 'PACE',
      vendName: 'PACE GROUP',
      service: 1008,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code', 'user_id', 'userId', 'UserID'),
      tuser: getCred('tuser', 'user_id', 'username', 'user', 'UserID', 'userId'),
      tpass: getCred('tpass', 'password', 'Password'),
      apikey: getCred('apikey', 'api_key', 'apiKey')
    }
  }

  if (isVayuVendor({ name }, code)) {
    creds = parseCredentials(authCredentials)
    return {
      vendCode: 'VAYU',
      vendName: 'VAYU EXPRESS',
      service: svcInt > 0 ? svcInt : 0,
      autotrack: 1,
      accode: getCred('customer_code', 'accode', 'acc_code'),
      tuser: '',
      tpass: '',
      apikey: getCred('api_company_id', 'company_code', 'company_id') || '8'
    }
  }

  // 1. Pacific Courier / Pace
  if (
    code === 'pc' || code.includes('pacific') || code.includes('pacifc') ||
    name.includes('pacific') || name.includes('pacifc') ||
    svcInt === 1007 || svcInt === 1008 ||
    svcStr.includes('pacific') || svcStr.includes('pace')
  ) {
    const isPace = code.includes('pace') || name.includes('pace') || svcInt === 1008
    return {
      vendCode: isPace ? 'PACE' : 'PACIFIC',
      vendName: isPace ? 'PACE GROUP' : 'PACIFIC',
      service: svcInt > 0 ? svcInt : (isPace ? 1008 : 1007),
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code', 'userId', 'UserID') || process.env.PACIFIC_LEGACY_USER_ID || '',
      tuser: getCred('tuser', 'username', 'user', 'UserID', 'userId') || process.env.PACIFIC_LEGACY_USER_ID || '',
      tpass: getCred('tpass', 'password', 'Password') || process.env.PACIFIC_LEGACY_PASSWORD || '',
      apikey: getCred('apikey', 'api_key', 'apiKey') || ''
    }
  }

  // 2. Bhabani Express
  if (
    code.includes('bhabani') || code.includes('bhavani') ||
    name.includes('bhabani') || name.includes('bhavani') ||
    svcInt === 1021 || svcStr.includes('bhabani') || svcStr.includes('bhavani')
  ) {
    return {
      vendCode: 'BHABANI',
      vendName: 'BHABANI',
      service: svcInt > 0 ? svcInt : 1021,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code') || 'T001',
      tuser: getCred('tuser', 'username') || '',
      tpass: getCred('tpass', 'password') || '',
      apikey: getCred('apikey', 'api_key') || ''
    }
  }

  // 3. ACX International
  if (
    code === 'acx' || code.includes('acx') ||
    name.includes('acx') ||
    svcInt === 1020 || svcStr.includes('acx')
  ) {
    return {
      vendCode: 'ACX',
      vendName: 'ACX',
      service: svcInt > 0 ? svcInt : 1020,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code') || 'A0967',
      tuser: getCred('tuser', 'username') || '',
      tpass: getCred('tpass', 'password') || '',
      apikey: getCred('apikey', 'api_key', 'company_id') || '60'
    }
  }

  // 4. FlySwift / TrackMate
  if (
    code === 'fm' || code.includes('flyswift') || code.includes('trackmate') || code.includes('fly') ||
    name.includes('flyswift') || name.includes('trackmate') || name.includes('fly') ||
    svcInt === 1019 || svcStr.includes('flyswift') || svcStr.includes('trackmate')
  ) {
    return {
      vendCode: 'FLYSWIFT',
      vendName: 'FLYSWIFT',
      service: svcInt > 0 ? svcInt : 1019,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code') || '1032',
      tuser: getCred('tuser', 'username') || '',
      tpass: getCred('tpass', 'password') || '',
      apikey: getCred('apikey', 'api_key') || ''
    }
  }

  // 5. Sairaj International
  if (
    code.includes('sairaj') || name.includes('sairaj') ||
    svcInt === 1022 || svcInt === 1009 || svcStr.includes('sairaj')
  ) {
    return {
      vendCode: 'SAIRAJ',
      vendName: 'SAIRAJ',
      service: svcInt > 0 ? svcInt : 1022,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code') || 'T001',
      tuser: getCred('tuser', 'username', 'email') || process.env.SAIRAJ_LEGACY_USERNAME || '',
      tpass: getCred('tpass', 'password') || '',
      apikey: getCred('apikey', 'api_key', 'company_id') || '144'
    }
  }

  // 6. Sain Express
  if (
    code.includes('sain') || name.includes('sain') ||
    svcInt === 1001 || svcStr.includes('sain')
  ) {
    return {
      vendCode: 'SAIN',
      vendName: 'SAIN',
      service: svcInt > 0 ? svcInt : 1001,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code') || '',
      tuser: getCred('tuser', 'username') || '',
      tpass: getCred('tpass', 'password') || '',
      apikey: getCred('apikey', 'api_key') || ''
    }
  }

  // 7. Imperial India (ITDServices platform)
  if (
    code.includes('imperial') || name.includes('imperial') ||
    svcStr.includes('imperial')
  ) {
    return {
      vendCode: 'IMPERIAL',
      vendName: 'IMPERIAL',
      service: svcInt > 0 ? svcInt : 1023,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code', 'customer_id') || 'P007',
      tuser: getCred('tuser', 'username', 'email') || process.env.IMPERIAL_LEGACY_USERNAME || '',
      tpass: getCred('tpass', 'password') || '',
      apikey: getCred('apikey', 'api_key', 'company_id') || '27'
    }
  }

  // 8. Atlantic Courier (eShip platform)
  if (code.includes('atlantic') || name.includes('atlantic')) {
    return {
      vendCode: 'ATLANTIC',
      vendName: 'ATLANTIC',
      service: svcInt > 0 ? svcInt : 1007,
      autotrack: 1,
      accode: getCred('accode', 'customer_code', 'acc_code') || '',
      tuser: getCred('tuser', 'username', 'user_id', 'UserID') || '',
      tpass: getCred('tpass', 'password', 'Password') || '',
      apikey: getCred('apikey', 'api_key') || ''
    }
  }

  // Fallback / custom service resolution
  const finalSvc = svcInt > 0 ? svcInt : 0
  const finalCode = (vendorCode || 'PXC').toUpperCase()
  const finalName = (vendorName || vendorCode || 'PXC').toUpperCase()

  return {
    vendCode: finalCode,
    vendName: finalName,
    service: finalSvc,
    autotrack: 1,
    accode: getCred('accode', 'customer_code', 'acc_code') || '',
    tuser: getCred('tuser', 'username') || '',
    tpass: getCred('tpass', 'password') || '',
    apikey: getCred('apikey', 'api_key') || ''
  }
}

/**
 * Insert or update a shipment in the remote AWBENTRY table.
 * 
 * IMPORTANT: Column-to-parameter alignment is CRITICAL. Every column in the SQL
 * must map 1:1 to its corresponding parameter value in the exact same position.
 * 
 * AWBENTRY field mapping (receiver section):
 *   CNEENAME      → receiverName
 *   CNEEADDRESS1  → receiverAddress1 (main address line)
 *   CNEEADDRESS2  → receiverAddress2 (address line 2)
 *   CNEEADDRESS3  → receiverState
 *   CNEEADDRESS4  → receiverCountry (destination country name)
 *   CNEEPINCODE   → receiverPincode
 *   CNEECITY      → receiverCity
 *   CNEEPHONE1    → receiverPhone
 *   CNEEPHONE2    → (empty)
 *
 * @param {Object} shipment - Full shipment object with sender/receiver fields
 * @param {Object} vendorResult - Vendor API push result (awbNumber, etc.)
 */
export async function syncToRemoteAwbEntry(shipment, vendorResult = {}) {
  try {
    const pool = getRemotePool()
    if (!pool) {
      console.log('[Remote AWBENTRY Sync] Skipped — Remote DB is disabled.')
      return { success: false, message: 'Remote DB disabled' }
    }

    const trackingNumber = shipment.tracking_number || shipment.order_id || ''
    const awbNo = parseInt(String(trackingNumber).replace(/\D/g, '')) || 0
    if (!awbNo) {
      console.warn('[Remote AWBENTRY Sync] Skipped — Invalid tracking number for AWBNO:', trackingNumber)
      return { success: false, message: 'Invalid AWBNO' }
    }

    // ── Extract Sender Fields ──
    const sender = shipment.senders || shipment.sender || {}

    const senderName = shipment.s_name || sender.name || shipment.sender_name || shipment.sender_company || ''
    const senderAddress1 = shipment.s_address || sender.address || shipment.sender_address || ''
    const senderAddress2 = shipment.sender_address_2 || shipment.s_address_2 || ''
    const senderState = shipment.s_state || sender.state || shipment.sender_state || ''
    const senderCity = shipment.s_city || sender.city || shipment.sender_city || 'SURAT'
    const senderPincode = shipment.s_pincode || sender.pincode || shipment.sender_pincode || ''
    const senderPhone = shipment.s_phone || sender.phone || shipment.sender_phone || '0'
    const senderCountry = shipment.s_country || sender.country || shipment.sender_country || 'INDIA'

    // GSTIN / Aadhar detection
    const senderGstinType = (shipment.sender_gstin_type || '').trim()
    const senderGstinNo = (shipment.sender_gstin_no || '').trim()
    // Match any variant: Aadhaar, Aadhar, AADHAR, aadhaar, etc.
    const isAadhar = /aadh/i.test(senderGstinType)
    const aadharNo = isAadhar ? senderGstinNo.replace(/\D/g, '') : ''
    const gstNo = /gst/i.test(senderGstinType) ? senderGstinNo : ''

    // ── Extract Receiver Fields ──
    const receiver = shipment.receivers || shipment.receiver || {}

    const receiverName = shipment.r_name || receiver.name || shipment.receiver_name || shipment.receiver_company || ''
    const receiverAddress1 = shipment.r_address || receiver.address || shipment.receiver_address || ''
    const receiverAddress2 = shipment.receiver_address_2 || shipment.r_address_2 || ''
    const receiverState = shipment.r_state || receiver.state || shipment.receiver_state || ''
    const receiverCity = shipment.r_city || receiver.city || shipment.receiver_city || ''
    const receiverPincode = shipment.r_pincode || receiver.pincode || shipment.receiver_pincode || ''
    const receiverPhone = shipment.r_phone || receiver.phone || shipment.receiver_phone || ''
    const receiverCountry = shipment.r_country || receiver.country || shipment.receiver_country || ''

    const destCode = resolveCountryCode(receiverCountry)
    const destName = resolveCountryName(receiverCountry)

    // ── Financial / Weight Fields ──
    const weight = parseFloat(shipment.weight) || 0
    const finalChgWt = parseFloat(shipment.final_chargeable_weight) || parseFloat(shipment.chargeable_weight) || (weight > 0 ? weight : 0)
    const chargeableWeight = finalChgWt > 0 ? Math.ceil(finalChgWt) : 0
    const shippingCharge = parseFloat(shipment.shipping_charge) || 0
    const extraCharge = parseFloat(shipment.extra_charge) || 0
    const totalAmount = parseFloat(shipment.total_amount) || (shippingCharge + extraCharge)
    const rate = parseFloat(shipment.rate_per_kg) || (chargeableWeight > 0 && shippingCharge > 0 ? Math.round((shippingCharge / chargeableWeight) * 100) / 100 : 0)

    const paymentMode = String(shipment.payment_mode || 'prepaid').toLowerCase()
    const paymentType = paymentMode === 'cod' ? 1 : (paymentMode === 'credit' ? 2 : 0)
    const receiptAmount = paymentMode === 'prepaid' ? totalAmount : 0

    const bookingDate = formatToYMD(shipment.booking_date || shipment.invoice_date || shipment.created_at)
    const pieces = parseInt(shipment.no_of_pieces) || 1

    // ── Resolve Vendor & Service Details ──
    let vendorName = shipment.vendor_name || ''
    let integrationCode = shipment.vac_vendor_code || ''
    let vendorCode = shipment.vendor_code || integrationCode
    let serviceCode = shipment.service_code || ''
    let authCredentials = shipment.vac_auth_credentials || shipment.vac_credentials || null

    if (shipment.vendor_config_id && (!vendorName || !vendorCode || !serviceCode || !authCredentials)) {
      try {
        const configRows = await query(
          'SELECT name, vendor_code, available_services, auth_credentials FROM vendor_api_configs WHERE id = ? LIMIT 1',
          [shipment.vendor_config_id]
        )
        if (configRows && configRows.length > 0) {
          const cfg = configRows[0]
          if (!vendorName) vendorName = cfg.name || ''
          integrationCode = cfg.vendor_code || integrationCode
          if (!vendorCode) vendorCode = integrationCode
          if (!authCredentials) authCredentials = cfg.auth_credentials
          if (!serviceCode && cfg.available_services) {
            let svcs = cfg.available_services
            if (typeof svcs === 'string') {
              try { svcs = JSON.parse(svcs) } catch {}
            }
            if (Array.isArray(svcs) && svcs.length > 0) {
              serviceCode = svcs[0].code || svcs[0].id || svcs[0].service || ''
            }
          }
        }
      } catch (err) {
        console.warn('[Remote AWBENTRY Sync] Failed to fetch vendor_api_configs from local DB:', err.message)
      }
    }

    const vendorAwb = shipment.vendor_awb_number || vendorResult.awbNumber || ''
    const vendorAwb2 = shipment.vendor_awb_number_2 || shipment.forwarding_no || vendorResult.vendorAwb2 || vendorResult.forwardingNo || vendorResult.forwarding_no || ''
    const reportingCode = ['pace', 'vayu'].includes(integrationCode.toLowerCase())
      ? integrationCode.toLowerCase()
      : vendorCode
    const vendorDetails = resolveVendorDetails(reportingCode, vendorName, serviceCode, authCredentials)
    const productCode = shipment.product_code || 'SPX'

    // ── Debug log to verify mappings ──
    console.log(`[Remote AWBENTRY Sync] Mapping for AWBNO ${awbNo}:`, JSON.stringify({
      VENDCODE: vendorDetails.vendCode,
      VENDNAME: vendorDetails.vendName,
      SERVICE: vendorDetails.service,
      ACCODE: vendorDetails.accode,
      VENDORAWB1: vendorAwb,
      DESTCODE: destCode,
      DESTNAME: destName,
      CNEECITY: receiverCity,
      CNEEPINCODE: receiverPincode,
      CNEEPHONE1: receiverPhone,
      CNEEADDRESS4: destName,
      CHARGEWEIGHT: chargeableWeight,
      RATE: rate,
      CHARGES: shippingCharge,
      ADJUSTMENT: extraCharge,
      TOTAL: totalAmount,
      vendor_code_raw: vendorCode,
      service_code_raw: serviceCode
    }))

    // Resolve customer code (ID) and customer name
    let custCode = 'W001'
    let custName = 'WALKING CUSTOMER'

    const isWalkin = shipment.customer_type === 'walkin' || (!shipment.customer_id && !shipment.customer_name)

    if (!isWalkin && shipment.customer_id) {
      custCode = String(shipment.customer_id)
      try {
        const [custRows] = await pool.query(
          'SELECT id, name, company FROM tbl_customers WHERE id = ? LIMIT 1',
          [shipment.customer_id]
        )
        if (custRows && custRows.length > 0) {
          custName = (custRows[0].name || custRows[0].company || shipment.customer_name || 'CUSTOMER').toUpperCase()
        } else {
          custName = (shipment.customer_name || shipment.sender_name || shipment.sender_company || 'CUSTOMER').toUpperCase()
        }
      } catch (cErr) {
        custName = (shipment.customer_name || shipment.sender_name || shipment.sender_company || 'CUSTOMER').toUpperCase()
      }
    } else if (!isWalkin && shipment.customer_name && shipment.customer_name !== 'Walk-in Customer') {
      custName = shipment.customer_name.toUpperCase()
    } else if (!isWalkin && (shipment.sender_email || shipment.sender_phone)) {
      try {
        const [custRows] = await pool.query(
          'SELECT id, name, company FROM tbl_customers WHERE (email != "" AND email IS NOT NULL AND LOWER(TRIM(email)) = ?) OR (phone != "" AND phone IS NOT NULL AND TRIM(phone) = ?) LIMIT 1',
          [(shipment.sender_email || '').trim().toLowerCase(), (shipment.sender_phone || '').trim()]
        )
        if (custRows && custRows.length > 0) {
          custCode = String(custRows[0].id)
          custName = (custRows[0].name || custRows[0].company || shipment.sender_name || 'CUSTOMER').toUpperCase()
        }
      } catch (custErr) {
        console.warn('[Remote AWBENTRY] Customer resolution notice:', custErr.message)
      }
    }

    // Fallback: check if this shipment originated from a customer booking request ONLY if not explicitly walk-in
    if (!isWalkin && custCode === 'W001') {
      try {
        const fromReq = shipment.from_request || shipment.booking_request_id || 0
        const reqAwb = shipment.request_awb || ''
        const [reqRows] = await pool.query(
          `SELECT customer_id, customer_name, customer_email, customer_phone 
           FROM booking_requests 
           WHERE (id > 0 AND id = ?) 
              OR (request_awb != '' AND request_awb = ?) 
              OR (tracking_number != '' AND tracking_number = ?)
           LIMIT 1`,
          [fromReq, reqAwb || String(awbNo), String(awbNo)]
        )
        if (reqRows && reqRows.length > 0) {
          if (reqRows[0].customer_id) {
            custCode = String(reqRows[0].customer_id)
            custName = (reqRows[0].customer_name || 'CUSTOMER').toUpperCase()
          } else if (reqRows[0].customer_email || reqRows[0].customer_phone) {
            const [custMatch] = await pool.query(
              'SELECT id, name FROM tbl_customers WHERE (email != "" AND email IS NOT NULL AND LOWER(TRIM(email)) = ?) OR (phone != "" AND phone IS NOT NULL AND TRIM(phone) = ?) LIMIT 1',
              [(reqRows[0].customer_email || '').trim().toLowerCase(), (reqRows[0].customer_phone || '').trim()]
            )
            if (custMatch && custMatch.length > 0) {
              custCode = String(custMatch[0].id)
              custName = (custMatch[0].name || reqRows[0].customer_name || 'CUSTOMER').toUpperCase()
            }
          }
        }
      } catch (reqLookupErr) {
        console.warn('[Remote AWBENTRY] Booking request customer lookup notice:', reqLookupErr.message)
      }
    }

    // Check if AWBNO already exists in remote AWBENTRY
    const [existingRows] = await pool.execute('SELECT AWBID, AWBNO, VENDORAWB1 FROM AWBENTRY WHERE AWBNO = ? LIMIT 1', [awbNo])

    if (existingRows.length > 0) {
      // ── UPDATE existing record ──
      const finalVendorAwb = vendorAwb || existingRows[0].VENDORAWB1 || String(awbNo)
      console.log(`[Remote AWBENTRY Sync] AWBNO ${awbNo} already exists (AWBID: ${existingRows[0].AWBID}). Updating...`)

      await pool.execute(
        `UPDATE AWBENTRY SET
          AWBDATE = ?, CARTONS = ?, ORIGIN = ?, CUSTCODE = ?, CUSTNAME = ?,
          SNAME = ?, SADDRESS1 = ?, SADDRESS2 = ?, SADDRESS3 = ?,
          SCITY = ?, SPINCODE = ?, SPHONE1 = ?, SPHONE2 = ?, SAADHARNO = ?,
          PRODCODE = ?, PRODNAME = ?, VENDCODE = ?, VENDNAME = ?, DESTCODE = ?, DESTNAME = ?,
          CNEENAME = ?, CNEEADDRESS1 = ?, CNEEADDRESS2 = ?, CNEEADDRESS3 = ?,
          CNEEADDRESS4 = ?, CNEEPINCODE = ?, CNEECITY = ?, CNEEPHONE1 = ?, CNEEPHONE2 = ?,
          PAYMENTTYPE = ?, ACTUALWEIGHT = ?, CHARGEWEIGHT = ?, RATE = ?, CHARGES = ?,
          ADJUSTMENT = ?, TOTAL = ?, NETAMOUNT = ?,
          VENDORAWB1 = ?, VENDORAWB2 = ?, REMARKS = ?, RECEIPTAMOUNT = ?,
          GSTNO = ?, GSTTYPE = ?,
          SERVICE = ?, AUTOTRACK = ?, TUSER = ?, TPASS = ?, ACCODE = ?, APIKEY = ?
        WHERE AWBNO = ?`,
        [
          // Row 1: Date, pieces, origin, customer
          bookingDate,              // AWBDATE
          pieces,                   // CARTONS
          'SRT',                    // ORIGIN
          custCode,                 // CUSTCODE
          custName,                 // CUSTNAME

          // Row 2: Sender details
          senderName,               // SNAME
          senderAddress1,           // SADDRESS1
          senderAddress2,           // SADDRESS2
          senderState,              // SADDRESS3
          senderCity,               // SCITY
          senderPincode,            // SPINCODE
          senderPhone,              // SPHONE1
          '',                       // SPHONE2  (always empty)
          aadharNo || null,         // SAADHARNO

          // Row 3: Product & Vendor
          productCode,              // PRODCODE
          productCode,              // PRODNAME
          vendorDetails.vendCode,   // VENDCODE
          vendorDetails.vendName,   // VENDNAME
          destCode,                 // DESTCODE  (2-letter code: US, GB, AE, etc.)
          destName,                 // DESTNAME  (full name: UNITED STATES, etc.)

          // Row 4: Consignee / Receiver
          receiverName,             // CNEENAME
          receiverAddress1,         // CNEEADDRESS1
          receiverAddress2,         // CNEEADDRESS2
          receiverState,            // CNEEADDRESS3  (state)
          destName,                 // CNEEADDRESS4  (country name for display)
          receiverPincode,          // CNEEPINCODE
          receiverCity,             // CNEECITY
          receiverPhone,            // CNEEPHONE1
          '',                       // CNEEPHONE2

          // Row 5: Payment & Weight
          paymentType,              // PAYMENTTYPE
          weight,                   // ACTUALWEIGHT
          chargeableWeight,         // CHARGEWEIGHT (ceiled)
          rate,                     // RATE
          shippingCharge,           // CHARGES

          // Row 6: Amounts
          extraCharge,              // ADJUSTMENT
          totalAmount,              // TOTAL
          totalAmount,              // NETAMOUNT

          // Row 7: AWBs, remarks
          finalVendorAwb,           // VENDORAWB1
          vendorAwb2,               // VENDORAWB2
          shipment.content_description || shipment.remarks || '',  // REMARKS
          receiptAmount,            // RECEIPTAMOUNT

          // Row 8: GST
          gstNo || null,            // GSTNO
          /gst/i.test(senderGstinType) ? 1 : 0,  // GSTTYPE

          // Row 9: Vendor tracking config
          vendorDetails.service,    // SERVICE
          vendorDetails.autotrack,  // AUTOTRACK
          vendorDetails.tuser,      // TUSER
          vendorDetails.tpass,      // TPASS
          vendorDetails.accode,     // ACCODE
          vendorDetails.apikey,     // APIKEY

          // WHERE clause
          awbNo                     // WHERE AWBNO = ?
        ]
      )
      console.log(`[Remote AWBENTRY Sync] Successfully updated AWBNO ${awbNo} in remote DB.`)
      await syncCustomerToRemoteRelatedTables(pool, shipment, awbNo, custCode, custName, isWalkin)
      await autoConfirmBookingRequestInRemoteDb(pool, shipment, awbNo)
      await autoSyncParcelHistoryEntries(pool, shipment, awbNo, senderCity, bookingDate, vendorAwb, vendorResult)
      return { success: true, action: 'updated', awbNo }
    }

    // ── INSERT new record into AWBENTRY ──
    console.log(`[Remote AWBENTRY Sync] Inserting new AWBNO ${awbNo} into remote AWBENTRY...`)
    const insertSql = `
      INSERT INTO AWBENTRY (
        DESTINATIONTYPE, AWBNO, AWBDATE, CARTONS, ORIGIN, CUSTCODE, CUSTNAME,
        SNAME, SADDRESS1, SADDRESS2, SADDRESS3, SCITY, SPINCODE, SPHONE1, SPHONE2, SAADHARNO,
        PRODCODE, PRODNAME, VENDCODE, VENDNAME, DESTCODE, DESTNAME,
        CNEENAME, CNEEADDRESS1, CNEEADDRESS2, CNEEADDRESS3, CNEEADDRESS4,
        CNEEPINCODE, CNEECITY, CNEEPHONE1, CNEEPHONE2,
        PAYMENTTYPE, ACTUALWEIGHT, CHARGEWEIGHT, RATE, CHARGES,
        SERVICECHARGE, COMMCHARGE, TOTAL, ADJUSTMENT, SURCHARGE, SERVICETAX, NETAMOUNT,
        VENDORAWB1, VENDORAWB2, REMARKS, RECEIPTAMOUNT,
        SGST, CGST, IGST, GSTNO, GSTTYPE,
        ENTRYTYPE, DOWNLOAD, BRANCHCODE, ALIAS, TCCSLABEL, SERVICE, AUTOTRACK, PODTOWEB, SHOWFWD, BOOKINGMAIL,
        TUSER, TPASS, ACCODE, APIKEY
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?
      )
    `

    const params = [
      // Row 1: Header info (7 values)
      0,                          // DESTINATIONTYPE (0 = International)
      awbNo,                      // AWBNO
      bookingDate,                // AWBDATE
      pieces,                     // CARTONS
      'SRT',                      // ORIGIN
      custCode,                   // CUSTCODE
      custName,                   // CUSTNAME

      // Row 2: Sender details (9 values)
      senderName,                 // SNAME
      senderAddress1,             // SADDRESS1
      senderAddress2,             // SADDRESS2
      senderState,                // SADDRESS3
      senderCity,                 // SCITY
      senderPincode,              // SPINCODE
      senderPhone,                // SPHONE1
      '',                         // SPHONE2  (always empty)
      aadharNo || null,           // SAADHARNO

      // Row 3: Product & Vendor (6 values)
      productCode,                // PRODCODE
      productCode,                // PRODNAME
      vendorDetails.vendCode,     // VENDCODE
      vendorDetails.vendName,     // VENDNAME
      destCode,                   // DESTCODE  (2-letter: US, GB, AE, etc.)
      destName,                   // DESTNAME  (full: UNITED STATES, etc.)

      // Row 4: Receiver / Consignee (9 values)
      receiverName,               // CNEENAME
      receiverAddress1,           // CNEEADDRESS1
      receiverAddress2,           // CNEEADDRESS2
      receiverState,              // CNEEADDRESS3  (receiver state)
      destName,                   // CNEEADDRESS4  (receiver country name)
      receiverPincode,            // CNEEPINCODE
      receiverCity,               // CNEECITY
      receiverPhone,              // CNEEPHONE1
      '',                         // CNEEPHONE2  (empty)

      // Row 5: Payment & Weight (5 values)
      paymentType,                // PAYMENTTYPE
      weight,                     // ACTUALWEIGHT (exact decimal)
      chargeableWeight,           // CHARGEWEIGHT (ceiled integer)
      rate,                       // RATE
      shippingCharge,             // CHARGES

      // Row 6: Service charges & totals (7 values)
      0.00,                       // SERVICECHARGE
      0.00,                       // COMMCHARGE
      totalAmount,                // TOTAL
      extraCharge,                // ADJUSTMENT
      0.00,                       // SURCHARGE
      0.00,                       // SERVICETAX
      totalAmount,                // NETAMOUNT

      // Row 7: Vendor AWB & Remarks (4 values)
      vendorAwb || String(awbNo), // VENDORAWB1
      vendorAwb2,                 // VENDORAWB2
      shipment.content_description || shipment.remarks || '',  // REMARKS
      receiptAmount,              // RECEIPTAMOUNT

      // Row 8: GST (5 values)
      0.00,                       // SGST
      0.00,                       // CGST
      0.00,                       // IGST
      gstNo || null,              // GSTNO
      /gst/i.test(senderGstinType) ? 1 : 0,  // GSTTYPE

      // Row 9: System fields (10 values)
      0,                          // ENTRYTYPE
      0,                          // DOWNLOAD
      '',                         // BRANCHCODE
      'MTX',                      // ALIAS
      0,                          // TCCSLABEL
      vendorDetails.service,      // SERVICE  (e.g. 1007 for Pacific)
      vendorDetails.autotrack,    // AUTOTRACK
      0,                          // PODTOWEB
      0,                          // SHOWFWD
      0,                          // BOOKINGMAIL

      // Row 10: Auth details (4 values)
      vendorDetails.tuser,        // TUSER
      vendorDetails.tpass,        // TPASS
      vendorDetails.accode,       // ACCODE
      vendorDetails.apikey        // APIKEY
    ]

    const [result] = await pool.execute(insertSql, params)
    console.log(`[Remote AWBENTRY Sync] Successfully inserted AWBNO ${awbNo} (AWBID: ${result.insertId}) into remote DB.`)
    await syncCustomerToRemoteRelatedTables(pool, shipment, awbNo, custCode, custName, isWalkin)
    await autoConfirmBookingRequestInRemoteDb(pool, shipment, awbNo)
    await autoSyncParcelHistoryEntries(pool, shipment, awbNo, senderCity, bookingDate, vendorAwb, vendorResult)

    return { success: true, action: 'inserted', awbId: result.insertId, awbNo }
  } catch (err) {
    console.error('[Remote AWBENTRY Sync] Error syncing to AWBENTRY:', err.message)
    // Non-blocking: return error info without crashing
    return { success: false, error: err.message }
  }
}

/**
 * Automatically reconcile and confirm any pending booking_requests linked to this shipment on the remote DB.
 */
async function autoConfirmBookingRequestInRemoteDb(pool, shipment, awbNo) {
  try {
    const reqRef = shipment.request_awb || shipment.order_reference || null
    const trk = String(shipment.tracking_number || awbNo || '')
    const shId = shipment.id || null
    const reqId = shipment.from_request || shipment.booking_request_id || null
    if (reqRef || trk || reqId) {
      const conds = []
      const p = [trk, shId]
      if (reqId) {
        conds.push('id = ?')
        p.push(reqId)
      }
      if (reqRef) {
        conds.push('request_awb = ?', 'order_reference = ?')
        p.push(reqRef, reqRef)
      }
      if (trk) {
        conds.push('tracking_number = ?')
        p.push(trk)
      }
      if (conds.length > 0) {
        await pool.execute(
          `UPDATE booking_requests 
           SET status = 'confirmed', tracking_number = ?, shipment_id = COALESCE(shipment_id, ?) 
           WHERE (${conds.join(' OR ')}) AND status IN ('pending', 'processing')`,
          p
        )
        console.log(`[Remote DB Auto-Confirm] Reconciled booking request for ref: ${reqId || reqRef || trk} -> confirmed`)
      }
    }
  } catch (err) {
    // Non-blocking
  }
}

/**
 * Insert an entry into the remote parcel_history table (Hostinger DB).
 * 
 * Schema:
 * - HISTORYID (int(11) AUTO_INCREMENT)
 * - AWBNO (int(11))
 * - date (date)
 * - time (time)
 * - activity (varchar(30))
 * - location (varchar(30))
 * 
 * @param {Object} shipment - Shipment or booking object
 * @param {string} activity - Status/activity text e.g. 'SHIPMENT BOOKED' (max 30 chars)
 * @param {string} location - Location string e.g. 'SURAT' (max 30 chars)
 */
export async function syncToRemoteParcelHistory(shipment, activity = 'SHIPMENT BOOKED', location = '', eventDateOverride = null) {
  try {
    const pool = getRemotePool()
    if (!pool) {
      console.log('[Remote parcel_history Sync] Skipped — Remote DB is disabled.')
      return { success: false, message: 'Remote DB disabled' }
    }

    const trackingNumber = shipment.tracking_number || shipment.order_id || ''
    const awbNo = parseInt(String(trackingNumber).replace(/\D/g, '')) || 0
    if (!awbNo) {
      console.warn('[Remote parcel_history Sync] Skipped — Invalid tracking number for AWBNO:', trackingNumber)
      return { success: false, message: 'Invalid AWBNO' }
    }

    let rawAct = String(activity || 'SHIPMENT BOOKED').toUpperCase().trim()
    const isManifestOrDispatch = rawAct.includes('MANIFEST') || rawAct.includes('DISPATCH')
    const isBooked = rawAct.includes('BOOK')

    // Enforce 30 char constraint safely
    const act = isManifestOrDispatch
      ? 'MANIFESTED & DISPATCHED'
      : (isBooked ? 'SHIPMENT BOOKED' : rawAct.slice(0, 30))

    // For dispatch/manifested events, use push date (today or eventDateOverride)
    // For booked events, keep original booking/draft date
    const bookingDate = eventDateOverride
      ? formatToYMD(eventDateOverride)
      : (isManifestOrDispatch ? formatToYMD(shipment.pushed_at || shipment.last_push_at || new Date()) : formatToYMD(shipment.booking_date || shipment.invoice_date || shipment.created_at || new Date()))
    const now = new Date()
    const currentTime = isBooked ? '10:00:00' : (now.toTimeString().split(' ')[0] || '11:15:00')
    const loc = String(location || shipment.s_city || shipment.sender_city || 'SURAT').toUpperCase().slice(0, 30)

    // Check if entry with identical AWBNO and matching activity already exists
    let existingQuery = 'SELECT HISTORYID FROM parcel_history WHERE AWBNO = ? AND activity = ? LIMIT 1'
    let existingParams = [awbNo, act]

    if (isBooked) {
      existingQuery = "SELECT HISTORYID FROM parcel_history WHERE AWBNO = ? AND (activity LIKE '%BOOK%' OR activity = 'SHIPMENT BOOKED') LIMIT 1"
      existingParams = [awbNo]
    } else if (isManifestOrDispatch) {
      existingQuery = "SELECT HISTORYID FROM parcel_history WHERE AWBNO = ? AND (activity LIKE '%MANIFEST%' OR activity LIKE '%DISPATCH%') LIMIT 1"
      existingParams = [awbNo]
    }

    const [existing] = await pool.execute(existingQuery, existingParams)

    if (existing.length > 0) {
      console.log(`[Remote parcel_history Sync] Entry for AWBNO ${awbNo} with activity '${act}' already exists (HISTORYID: ${existing[0].HISTORYID}).`)
      return { success: true, action: 'already_exists', historyId: existing[0].HISTORYID }
    }

    console.log(`[Remote parcel_history Sync] Inserting '${act}' into parcel_history for AWBNO ${awbNo} on date ${bookingDate}...`)
    const [result] = await pool.execute(
      'INSERT INTO parcel_history (AWBNO, `date`, `time`, activity, location) VALUES (?, ?, ?, ?, ?)',
      [awbNo, bookingDate, currentTime, act, loc]
    )

    console.log(`[Remote parcel_history Sync] Successfully inserted into parcel_history for AWBNO ${awbNo} (HISTORYID: ${result.insertId}).`)
    return { success: true, action: 'inserted', historyId: result.insertId, awbNo }
  } catch (err) {
    console.error('[Remote parcel_history Sync] Error syncing to parcel_history:', err.message)
    // Non-blocking
    return { success: false, error: err.message }
  }
}

/**
 * Auto-sync helper to guarantee both initial tracking entries exist in remote parcel_history:
 * 1. SHIPMENT BOOKED (with original booking date)
 * 2. MANIFESTED & DISPATCHED (with push date, if pushed to vendor)
 */
export async function autoSyncParcelHistoryEntries(pool, shipment, awbNo, senderCity, bookingDate, vendorAwb, vendorResult = {}) {
  try {
    if (!pool || !awbNo) return
    const loc = String(senderCity || shipment.s_city || shipment.sender_city || 'SURAT').toUpperCase().slice(0, 30)
    const bDate = formatToYMD(bookingDate || shipment.booking_date || shipment.invoice_date || shipment.created_at || new Date())
    const now = new Date()
    const currentTime = now.toTimeString().split(' ')[0] || '11:15:00'

    // 1. Check and ensure 'SHIPMENT BOOKED' exists
    const [existingBooked] = await pool.execute(
      "SELECT HISTORYID FROM parcel_history WHERE AWBNO = ? AND (activity LIKE '%BOOK%' OR activity = 'SHIPMENT BOOKED') LIMIT 1",
      [awbNo]
    )
    if (existingBooked.length === 0) {
      console.log(`[Remote parcel_history AutoSync] Inserting SHIPMENT BOOKED for AWBNO ${awbNo}...`)
      await pool.execute(
        'INSERT INTO parcel_history (AWBNO, `date`, `time`, activity, location) VALUES (?, ?, ?, ?, ?)',
        [awbNo, bDate, '10:00:00', 'SHIPMENT BOOKED', loc]
      )
    }

    // 2. Check if shipment has been pushed to vendor / dispatched
    const isExplicitDraft = String(shipment.status || '').toLowerCase() === 'draft' && shipment.vendor_push_status !== 'success' && !shipment.is_locked && !shipment.is_pushed_to_vendor

    const hasRealVendorAwb = Boolean(
      (vendorAwb && String(vendorAwb).trim() !== '' && String(vendorAwb).trim() !== String(awbNo) && String(vendorAwb).trim() !== '0') ||
      (shipment.vendor_awb_number && String(shipment.vendor_awb_number).trim() !== '' && String(shipment.vendor_awb_number).trim() !== String(awbNo) && String(shipment.vendor_awb_number).trim() !== '0') ||
      (shipment.vendor_awb && String(shipment.vendor_awb).trim() !== '' && String(shipment.vendor_awb).trim() !== String(awbNo) && String(shipment.vendor_awb).trim() !== '0') ||
      (vendorResult?.vendorAwb && String(vendorResult.vendorAwb).trim() !== String(awbNo) && String(vendorResult.vendorAwb).trim() !== '0') ||
      (vendorResult?.awbNo && String(vendorResult.awbNo).trim() !== String(awbNo) && String(vendorResult.awbNo).trim() !== '0') ||
      (vendorResult?.awbNumber && String(vendorResult.awbNumber).trim() !== String(awbNo) && String(vendorResult.awbNumber).trim() !== '0')
    )

    const isPushed = !isExplicitDraft && (
      Boolean(shipment.is_pushed_to_vendor) ||
      shipment.vendor_push_status === 'success' ||
      Boolean(shipment.is_locked) ||
      hasRealVendorAwb ||
      ['manifested', 'dispatched', 'in_transit', 'out_for_delivery', 'delivered'].includes(String(shipment.tracking_status || shipment.status || '').toLowerCase())
    )

    if (isPushed) {
      const [existingManifest] = await pool.execute(
        "SELECT HISTORYID FROM parcel_history WHERE AWBNO = ? AND (activity LIKE '%MANIFEST%' OR activity LIKE '%DISPATCH%') LIMIT 1",
        [awbNo]
      )
      if (existingManifest.length === 0) {
        let pushDate = bDate
        let pushTime = currentTime
        if (shipment.pushed_at || shipment.last_push_at) {
          const pRaw = shipment.pushed_at || shipment.last_push_at
          pushDate = formatToYMD(pRaw)
          const pObj = new Date(pRaw)
          if (!isNaN(pObj.getTime())) {
            pushTime = pObj.toTimeString().split(' ')[0] || currentTime
          }
        }
        console.log(`[Remote parcel_history AutoSync] Inserting MANIFESTED & DISPATCHED for AWBNO ${awbNo} on ${pushDate}...`)
        await pool.execute(
          'INSERT INTO parcel_history (AWBNO, `date`, `time`, activity, location) VALUES (?, ?, ?, ?, ?)',
          [awbNo, pushDate, pushTime, 'MANIFESTED & DISPATCHED', loc]
        )
      }
    } else {
      // Draft shipment: clean up any errantly inserted manifest/dispatch records from parcel_history
      await pool.execute(
        "DELETE FROM parcel_history WHERE AWBNO = ? AND (activity LIKE '%MANIFEST%' OR activity LIKE '%DISPATCH%')",
        [awbNo]
      )
    }
  } catch (err) {
    console.error('[Remote parcel_history AutoSync] Error:', err.message)
  }
}

/**
 * Direct sync of booking request status update to remote Hostinger database.
 * Ensures customer portal immediately reflects 'confirmed'/'processing'/'rejected' status & tracking number.
 */
export async function syncBookingRequestStatusToRemoteDb({ requestAwb, requestId, status, shipmentId, trackingNumber, adminNotes, shippingCharge, totalAmount }) {
  try {
    const pool = getRemotePool()
    if (!pool) return false

    const updates = []
    const params = []

    if (status) {
      updates.push('status = ?')
      params.push(status)
    }
    if (shipmentId !== undefined) {
      updates.push('shipment_id = ?')
      params.push(shipmentId)
    }
    if (trackingNumber !== undefined) {
      updates.push('tracking_number = ?')
      params.push(trackingNumber)
    }
    if (adminNotes !== undefined) {
      updates.push('admin_notes = ?')
      params.push(adminNotes)
    }
    if (shippingCharge !== undefined && shippingCharge !== null) {
      updates.push('shipping_charge = ?')
      params.push(shippingCharge)
    }
    if (totalAmount !== undefined && totalAmount !== null) {
      updates.push('total_amount = ?')
      params.push(totalAmount)
    }

    if (updates.length === 0) return false

    // Identify target row on remote Hostinger DB:
    // request_awb is the canonical unique identifier between WP/Hostinger and local DB.
    // Local requestId may not match remote auto-increment id, so request_awb MUST be prioritized.
    let whereClause = ''
    if (requestAwb) {
      whereClause = 'request_awb = ?'
      params.push(requestAwb)
    } else if (trackingNumber) {
      whereClause = 'tracking_number = ? OR request_awb = ?'
      params.push(trackingNumber, trackingNumber)
    } else if (shipmentId) {
      whereClause = 'shipment_id = ?'
      params.push(shipmentId)
    } else if (requestId) {
      whereClause = 'id = ?'
      params.push(requestId)
    } else {
      return false
    }

    const [updateResult] = await pool.execute(
      `UPDATE booking_requests SET ${updates.join(', ')} WHERE ${whereClause}`,
      params
    )
    console.log(`[Remote DB Booking Request Sync] Status updated for ${requestAwb || requestId} -> ${status} (affectedRows: ${updateResult?.affectedRows ?? 0})`)

    // Insert timeline entry into remote request_updates if row found
    try {
      let targetReqId = null
      if (requestAwb) {
        const [rRows] = await pool.query('SELECT id FROM booking_requests WHERE request_awb = ? LIMIT 1', [requestAwb])
        if (rRows && rRows.length > 0) targetReqId = rRows[0].id
      }
      if (targetReqId) {
        const desc = `Booking confirmed. Tracking Number: ${trackingNumber || ''}${parseFloat(totalAmount) > 0 ? ` · Total Bill: ₹${parseFloat(totalAmount).toFixed(2)}` : ''}`
        await pool.query(
          'INSERT INTO request_updates (request_id, update_type, title, description, metadata) VALUES (?, ?, ?, ?, ?)',
          [targetReqId, 'shipment_created', 'Shipment Confirmed', desc, JSON.stringify({ shipment_id: shipmentId, tracking_number: trackingNumber, total_amount: totalAmount, shipping_charge: shippingCharge })]
        )
      }
    } catch {}

    return true
  } catch (err) {
    console.warn('[Remote DB Booking Request Sync Warning]:', err.message)
    return false
  }
}

/**
 * Direct sync of a new booking request to the remote Hostinger database.
 * Guarantees that requests submitted by customers appear immediately in the customer portal.
 */
export async function syncBookingRequestToRemoteDb(reqData) {
  try {
    const pool = getRemotePool()
    if (!pool) return false

    const awb = reqData.request_awb
    if (!awb) return false

    const [existing] = await pool.query('SELECT id FROM booking_requests WHERE request_awb = ? LIMIT 1', [awb])
    if (existing && existing.length > 0) return true

    const parcelsJson = typeof reqData.parcels === 'string' ? reqData.parcels : (Array.isArray(reqData.parcels) ? JSON.stringify(reqData.parcels) : null)
    const invItemsJson = typeof reqData.invoice_items === 'string' ? reqData.invoice_items : (Array.isArray(reqData.invoice_items) ? JSON.stringify(reqData.invoice_items) : null)
    const docsJson = typeof reqData.documents === 'string' ? reqData.documents : (Array.isArray(reqData.documents) ? JSON.stringify(reqData.documents) : null)

    await pool.query(
      `INSERT INTO booking_requests (
        request_awb, customer_id, customer_name, customer_email, customer_phone, customer_company,
        sender_name, sender_company, sender_email, sender_phone,
        sender_address, sender_address_2, sender_city, sender_pincode,
        sender_state, sender_country, sender_gstin_type, sender_gstin_no,
        receiver_name, receiver_email, receiver_phone,
        receiver_address, receiver_address_2, receiver_city, receiver_pincode,
        receiver_state, receiver_country, receiver_gstin_type, receiver_gstin_no,
        package_type, weight, \`length\`, length_cm, breadth, height, no_of_pieces,
        content_description, declared_value, is_fragile, remarks,
        order_reference, payment_mode, shipping_charge,
        invoice_type, invoice_currency, hs_code, export_reason, terms_of_trade, invoice_note,
        invoice_items, parcels, documents, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        awb,
        reqData.customer_id || null,
        reqData.customer_name || '',
        reqData.customer_email || '',
        reqData.customer_phone || '',
        reqData.customer_company || '',
        reqData.sender_name || '', reqData.sender_company || '',
        reqData.sender_email || '', reqData.sender_phone || '',
        reqData.sender_address || '', reqData.sender_address_2 || '',
        reqData.sender_city || '', reqData.sender_pincode || '',
        reqData.sender_state || '', reqData.sender_country || 'INDIA',
        reqData.sender_gstin_type || '', reqData.sender_gstin_no || '',
        reqData.receiver_name || '', reqData.receiver_email || '', reqData.receiver_phone || '',
        reqData.receiver_address || '', reqData.receiver_address_2 || '',
        reqData.receiver_city || '', reqData.receiver_pincode || '',
        reqData.receiver_state || '', reqData.receiver_country || '',
        reqData.receiver_gstin_type || '', reqData.receiver_gstin_no || '',
        reqData.package_type || 'parcel',
        parseFloat(reqData.weight) || 0,
        parseFloat(reqData.length || reqData.length_cm) || 0,
        parseFloat(reqData.length || reqData.length_cm) || 0,
        parseFloat(reqData.breadth) || 0,
        parseFloat(reqData.height) || 0,
        parseInt(reqData.no_of_pieces) || 1,
        reqData.content_description || '',
        parseFloat(reqData.declared_value) || 0,
        reqData.is_fragile ? 1 : 0,
        reqData.remarks || '',
        reqData.order_reference || '',
        reqData.payment_mode || 'prepaid',
        parseFloat(reqData.shipping_charge) || 0,
        reqData.invoice_type || 'INVOICE',
        reqData.invoice_currency || 'INR',
        reqData.hs_code || '',
        reqData.export_reason || '',
        reqData.terms_of_trade || 'CIF',
        reqData.invoice_note || '',
        invItemsJson,
        parcelsJson,
        docsJson,
        reqData.status || 'pending'
      ]
    )
    console.log(`[Remote DB Booking Request Sync] New request inserted: ${awb}`)
    return true
  } catch (err) {
    console.warn('[Remote DB Booking Request Insert Warning]:', err.message)
    return false
  }
}

/**
 * Insert an initial AWBENTRY row + 'SHIPMENT BOOKED' parcel_history entry
 * when a customer creates a new booking request.
 * This makes the shipment visible in the customer portal immediately.
 */
export async function syncInitialRequestToAwbEntry(reqData) {
  try {
    const pool = getRemotePool()
    if (!pool) return false

    const awb = reqData.request_awb
    if (!awb) return false

    // Check if already exists in AWBENTRY
    const [existing] = await pool.query('SELECT AWBNO FROM AWBENTRY WHERE AWBNO = ? LIMIT 1', [awb])
    if (existing && existing.length > 0) {
      console.log(`[Remote DB] AWBENTRY already exists for ${awb}, skipping initial insert`)
      return true
    }

    const custCode = reqData.customer_id ? String(reqData.customer_id) : ''
    const custName = (reqData.customer_name || '').slice(0, 100)
    const senderName = (reqData.sender_name || '').slice(0, 100)
    const senderAddr1 = (reqData.sender_address || '').slice(0, 200)
    const senderAddr2 = (reqData.sender_address_2 || '').slice(0, 200)
    const senderCity = (reqData.sender_city || '').slice(0, 100)
    const senderPin = (reqData.sender_pincode || '').slice(0, 10)
    const senderPhone = (reqData.sender_phone || '').slice(0, 20)
    const cneeName = (reqData.receiver_name || '').slice(0, 100)
    const cneeAddr1 = (reqData.receiver_address || '').slice(0, 200)
    const cneeAddr2 = (reqData.receiver_address_2 || '').slice(0, 200)
    const cneeCity = (reqData.receiver_city || '').slice(0, 100)
    const cneePin = (reqData.receiver_pincode || '').slice(0, 10)
    const cneePhone = (reqData.receiver_phone || '').slice(0, 20)
    const destName = (reqData.receiver_city || reqData.receiver_country || '').slice(0, 100)
    const weight = parseFloat(reqData.weight) || 0
    const pieces = parseInt(reqData.no_of_pieces) || 1
    const payType = (reqData.payment_mode || 'prepaid').toUpperCase()

    await pool.query(
      `INSERT INTO AWBENTRY (
        AWBNO, AWBDATE, CUSTCODE, CUSTNAME,
        SNAME, SADDRESS1, SADDRESS2, SCITY, SPINCODE, SPHONE1,
        CNEENAME, CNEEADDRESS1, CNEEADDRESS2, CNEECITY, CNEEPINCODE, CNEEPHONE1,
        DESTNAME, ACTUALWEIGHT, CHARGEWEIGHT, CARTONS, PAYMENTTYPE, REMARKS
      ) VALUES (?, CURDATE(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        awb, custCode, custName,
        senderName, senderAddr1, senderAddr2, senderCity, senderPin, senderPhone,
        cneeName, cneeAddr1, cneeAddr2, cneeCity, cneePin, cneePhone,
        destName, weight, weight, pieces, payType,
        `Booking Request - ${reqData.content_description || 'Customer Submission'}`
      ]
    )

    // Insert initial parcel_history entry
    const now = new Date()
    const dateStr = now.toISOString().slice(0, 10)
    const timeStr = now.toTimeString().slice(0, 8)

    await pool.query(
      `INSERT INTO parcel_history (AWBNO, date, time, activity, location)
       VALUES (?, ?, ?, 'SHIPMENT BOOKED', ?)`,
      [awb, dateStr, timeStr, senderCity || 'ORIGIN']
    )

    console.log(`[Remote DB] Initial AWBENTRY + parcel_history created for request ${awb}`)
    return true
  } catch (err) {
    console.warn('[Remote DB Initial AWBENTRY Insert Warning]:', err.message)
    return false
  }
}

/**
 * Cancel a pending booking request in the remote DB.
 * - Checks status; refuses if already confirmed
 * - Updates booking_requests.status = 'cancelled'
 * - Adds 'SHIPMENT CANCELLED' to parcel_history
 */
export async function cancelBookingRequestInRemoteDb(requestAwb, customerId) {
  try {
    const pool = getRemotePool()
    if (!pool) return { success: false, message: 'Remote DB not available' }

    if (!requestAwb) return { success: false, message: 'No AWB provided' }

    // Check current status
    const [rows] = await pool.query(
      'SELECT id, status, customer_id FROM booking_requests WHERE request_awb = ? LIMIT 1',
      [requestAwb]
    )

    if (!rows || rows.length === 0) {
      return { success: false, message: 'Booking request not found' }
    }

    const req = rows[0]

    if (req.status === 'confirmed') {
      return { success: false, message: 'Confirmed bookings cannot be cancelled' }
    }

    // Verify ownership if customerId provided
    if (customerId && req.customer_id && String(req.customer_id) !== String(customerId)) {
      return { success: false, message: 'You do not have permission to cancel this request' }
    }

    // Update status to cancelled
    await pool.query(
      'UPDATE booking_requests SET status = ? WHERE request_awb = ?',
      ['cancelled', requestAwb]
    )

    // Add cancellation entry to parcel_history
    const now = new Date()
    const dateStr = now.toISOString().slice(0, 10)
    const timeStr = now.toTimeString().slice(0, 8)

    await pool.query(
      `INSERT INTO parcel_history (AWBNO, date, time, activity, location)
       VALUES (?, ?, ?, 'SHIPMENT CANCELLED', 'SYSTEM')`,
      [requestAwb, dateStr, timeStr]
    )

    console.log(`[Remote DB] Booking request ${requestAwb} cancelled`)
    return { success: true }
  } catch (err) {
    console.error('[Remote DB Cancel Request Error]:', err.message)
    return { success: false, message: err.message }
  }
}

/**
 * Permanently delete a booking request from the remote Hostinger database.
 */
export async function deleteBookingRequestFromRemoteDb(requestAwb) {
  try {
    const pool = getRemotePool()
    if (!pool || !requestAwb) return { success: false }

    await pool.query('DELETE FROM request_updates WHERE request_id IN (SELECT id FROM booking_requests WHERE request_awb = ?)', [requestAwb]).catch(() => {})
    await pool.query('DELETE FROM booking_requests WHERE request_awb = ?', [requestAwb])
    await pool.query('DELETE FROM AWBENTRY WHERE AWBNO = ?', [requestAwb]).catch(() => {})

    console.log(`[Remote DB] Booking request ${requestAwb} deleted`)
    return { success: true }
  } catch (err) {
    console.error('[Remote DB Delete Request Error]:', err.message)
    return { success: false, message: err.message }
  }
}

/**
 * Permanently delete shipments from the remote Hostinger database.
 *
 * @param {Array<Object|string|number>} shipments - List of shipment objects or tracking numbers/IDs
 */
export async function deleteShipmentsFromRemoteDb(shipments) {
  try {
    const pool = getRemotePool()
    if (!pool) return { success: false, message: 'Remote DB not available' }
    if (!shipments || (Array.isArray(shipments) && shipments.length === 0)) {
      return { success: false, message: 'No shipments specified' }
    }

    const items = Array.isArray(shipments) ? shipments : [shipments]
    const awbNumbers = new Set()
    const numericAwbs = new Set()
    const ids = new Set()

    for (const item of items) {
      if (typeof item === 'object' && item !== null) {
        if (item.tracking_number) awbNumbers.add(String(item.tracking_number).trim())
        if (item.order_id) awbNumbers.add(String(item.order_id).trim())
        if (item.vendor_awb_number) awbNumbers.add(String(item.vendor_awb_number).trim())
        if (item.id) ids.add(item.id)
      } else if (item) {
        awbNumbers.add(String(item).trim())
        if (!isNaN(item)) {
          numericAwbs.add(parseInt(item))
          ids.add(item)
        }
      }
    }

    const awbArray = Array.from(awbNumbers).filter(Boolean)
    const idArray = Array.from(ids).filter(Boolean)

    if (awbArray.length === 0 && idArray.length === 0) {
      return { success: true, message: 'No valid shipment keys' }
    }

    console.log(`[Remote DB] Permanently deleting shipments: AWBs=[${awbArray.join(', ')}], IDs=[${idArray.join(', ')}]`)

    // 1. Delete from AWBENTRY
    if (awbArray.length > 0) {
      const phs = awbArray.map(() => '?').join(',')
      try {
        await pool.query(
          `DELETE FROM AWBENTRY WHERE AWBNO IN (${phs}) OR CAST(AWBNO AS CHAR) IN (${phs}) OR VENDORAWB1 IN (${phs}) OR VENDORAWB2 IN (${phs})`,
          [...awbArray, ...awbArray, ...awbArray, ...awbArray]
        )
      } catch (err) {
        console.warn('[Remote DB Delete AWBENTRY Warning]:', err.message)
      }
    }

    // 2. Delete from parcel_history
    if (awbArray.length > 0) {
      const phs = awbArray.map(() => '?').join(',')
      try {
        await pool.query(
          `DELETE FROM parcel_history WHERE AWBNO IN (${phs}) OR CAST(AWBNO AS CHAR) IN (${phs})`,
          [...awbArray, ...awbArray]
        )
      } catch (err) {
        console.warn('[Remote DB Delete parcel_history Warning]:', err.message)
      }
    }

    // 3. Delete from booking_requests & request_updates
    if (awbArray.length > 0 || idArray.length > 0) {
      try {
        const conds = []
        const params = []
        if (awbArray.length > 0) {
          const phs = awbArray.map(() => '?').join(',')
          conds.push(`request_awb IN (${phs})`, `tracking_number IN (${phs})`)
          params.push(...awbArray, ...awbArray)
        }
        if (idArray.length > 0) {
          const phs = idArray.map(() => '?').join(',')
          conds.push(`id IN (${phs})`, `shipment_id IN (${phs})`)
          params.push(...idArray, ...idArray)
        }

        // Find matching request IDs first to remove updates
        const [reqRows] = await pool.query(`SELECT id FROM booking_requests WHERE ${conds.join(' OR ')}`, params)
        if (reqRows && reqRows.length > 0) {
          const reqIds = reqRows.map(r => r.id)
          const reqPhs = reqIds.map(() => '?').join(',')
          await pool.query(`DELETE FROM request_updates WHERE request_id IN (${reqPhs})`, reqIds)
        }

        await pool.query(`DELETE FROM booking_requests WHERE ${conds.join(' OR ')}`, params)
      } catch (err) {
        console.warn('[Remote DB Delete booking_requests Warning]:', err.message)
      }
    }

    // 4. Delete from shipments table if exists in remote DB
    if (awbArray.length > 0 || idArray.length > 0) {
      try {
        const conds = []
        const params = []
        if (awbArray.length > 0) {
          const phs = awbArray.map(() => '?').join(',')
          conds.push(`tracking_number IN (${phs})`, `order_id IN (${phs})`)
          params.push(...awbArray, ...awbArray)
        }
        if (idArray.length > 0) {
          const phs = idArray.map(() => '?').join(',')
          conds.push(`id IN (${phs})`)
          params.push(...idArray)
        }
        await pool.query(`DELETE FROM shipments WHERE ${conds.join(' OR ')}`, params)
      } catch {}
    }

    console.log(`[Remote DB] Shipments permanently removed from remote Hostinger DB`)
    return { success: true }
  } catch (err) {
    console.error('[Remote DB Delete Shipments Error]:', err.message)
    return { success: false, message: err.message }
  }
}

/**
 * Internal helper to update customer ID and name in remote booking_requests and shipments tables.
 */
async function syncCustomerToRemoteRelatedTables(pool, shipment, awbNo, custCode, custName, isWalkin) {
  try {
    const targetCustId = isWalkin ? null : (shipment.customer_id ? parseInt(shipment.customer_id) : (custCode !== 'W001' ? parseInt(custCode) : null))
    const targetCustName = isWalkin ? 'Walk-in Customer' : (custName || shipment.customer_name || 'Customer')
    const invItemsVal = shipment.invoice_items ? (typeof shipment.invoice_items === 'string' ? shipment.invoice_items : JSON.stringify(shipment.invoice_items)) : null
    const parcelsVal = shipment.parcels ? (typeof shipment.parcels === 'string' ? shipment.parcels : JSON.stringify(shipment.parcels)) : null

    // 1. Update booking_requests in remote DB
    const brConds = []
    const brParams = [targetCustId, targetCustName]
    let brSetSql = 'customer_id = ?, customer_name = ?'
    if (invItemsVal) {
      brSetSql += ', invoice_items = ?'
      brParams.push(invItemsVal)
    }
    if (parcelsVal) {
      brSetSql += ', parcels = ?'
      brParams.push(parcelsVal)
    }

    if (shipment.from_request || shipment.booking_request_id) {
      brConds.push('id = ?')
      brParams.push(shipment.from_request || shipment.booking_request_id)
    }
    if (shipment.request_awb) {
      brConds.push('request_awb = ?')
      brParams.push(String(shipment.request_awb))
    }
    if (awbNo) {
      brConds.push('request_awb = ?', 'tracking_number = ?')
      brParams.push(String(awbNo), String(awbNo))
    }
    if (shipment.id) {
      brConds.push('shipment_id = ?')
      brParams.push(shipment.id)
    }

    let updatedRows = 0
    if (brConds.length > 0) {
      const [updateRes] = await pool.query(
        `UPDATE booking_requests SET ${brSetSql} WHERE ${brConds.join(' OR ')}`,
        brParams
      )
      updatedRows = updateRes?.affectedRows || 0
      console.log(`[Remote DB] Synced customer_id=${targetCustId} (${targetCustName}) & invoice items to booking_requests (affected: ${updatedRows})`)
    }

    // If no existing booking_requests was updated, and we have an AWBNO:
    // Insert into booking_requests so the customer portal immediately displays item details & parcels
    if (updatedRows === 0 && awbNo) {
      try {
        const reqAwb = String(shipment.request_awb || awbNo)
        const sender = shipment.senders || shipment.sender || {}
        const receiver = shipment.receivers || shipment.receiver || {}
        const senderPhone = shipment.s_phone || sender.phone || shipment.sender_phone || ''
        const receiverPhone = shipment.r_phone || receiver.phone || shipment.receiver_phone || ''
        const sAddress = shipment.s_address || sender.address || shipment.sender_address || ''
        const rAddress = shipment.r_address || receiver.address || shipment.receiver_address || ''
        const sCity = shipment.s_city || sender.city || shipment.sender_city || 'SURAT'
        const rCity = shipment.r_city || receiver.city || shipment.receiver_city || ''
        const sPincode = shipment.s_pincode || sender.pincode || shipment.sender_pincode || ''
        const rPincode = shipment.r_pincode || receiver.pincode || shipment.receiver_pincode || ''
        const sCountry = shipment.s_country || sender.country || shipment.sender_country || 'INDIA'
        const rCountry = shipment.r_country || receiver.country || shipment.receiver_country || ''

        await pool.query(
          `INSERT INTO booking_requests (
            customer_id, customer_name, request_awb, tracking_number, shipment_id,
            sender_name, sender_company, sender_email, sender_phone,
            sender_address, sender_address_2, sender_city, sender_pincode, sender_state, sender_country,
            receiver_name, receiver_company, receiver_email, receiver_phone,
            receiver_address, receiver_address_2, receiver_city, receiver_pincode, receiver_state, receiver_country,
            package_type, weight, \`length\`, length_cm, breadth, height, no_of_pieces,
            content_description, declared_value, shipping_charge, total_amount,
            payment_mode, invoice_items, parcels, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            customer_id = VALUES(customer_id),
            customer_name = VALUES(customer_name),
            tracking_number = VALUES(tracking_number),
            invoice_items = COALESCE(VALUES(invoice_items), invoice_items),
            parcels = COALESCE(VALUES(parcels), parcels),
            shipping_charge = VALUES(shipping_charge),
            total_amount = VALUES(total_amount)`,
          [
            targetCustId,
            targetCustName,
            reqAwb,
            String(awbNo),
            shipment.id || null,
            shipment.s_name || sender.name || shipment.sender_name || '',
            shipment.sender_company || sender.company || '',
            shipment.sender_email || sender.email || '',
            senderPhone,
            sAddress,
            shipment.sender_address_2 || sender.address_2 || '',
            sCity,
            sPincode,
            shipment.s_state || sender.state || shipment.sender_state || '',
            sCountry,
            shipment.r_name || receiver.name || shipment.receiver_name || '',
            shipment.receiver_company || receiver.company || '',
            shipment.receiver_email || receiver.email || '',
            receiverPhone,
            rAddress,
            shipment.receiver_address_2 || receiver.address_2 || '',
            rCity,
            rPincode,
            shipment.r_state || receiver.state || shipment.receiver_state || '',
            rCountry,
            shipment.package_type || 'parcel',
            parseFloat(shipment.weight) || 0,
            parseFloat(shipment.length) || 0,
            parseFloat(shipment.length) || 0,
            parseFloat(shipment.breadth) || 0,
            parseFloat(shipment.height) || 0,
            parseInt(shipment.no_of_pieces) || 1,
            shipment.content_description || '',
            parseFloat(shipment.declared_value) || 0,
            parseFloat(shipment.shipping_charge) || 0,
            parseFloat(shipment.total_amount) || 0,
            shipment.payment_mode || 'prepaid',
            invItemsVal,
            parcelsVal,
            'confirmed'
          ]
        )
        console.log(`[Remote DB] Inserted booking_requests record for AWB ${awbNo} with invoice_items & parcels`)
      } catch (insertBrErr) {
        console.warn('[Remote DB Sync Related Tables Insert Warning]:', insertBrErr.message)
      }
    }

    // 2. Update shipments in remote DB if table exists
    const shpConds = []
    const shpParams = [targetCustId, targetCustName, isWalkin ? 'walkin' : 'registered']
    let shpSetSql = 'customer_id = ?, customer_name = ?, customer_type = ?'
    if (invItemsVal) {
      shpSetSql += ', invoice_items = ?'
      shpParams.push(invItemsVal)
    }
    if (parcelsVal) {
      shpSetSql += ', parcels = ?'
      shpParams.push(parcelsVal)
    }

    if (awbNo) {
      shpConds.push('tracking_number = ?', 'order_id = ?')
      shpParams.push(String(awbNo), String(awbNo))
    }
    if (shipment.id) {
      shpConds.push('id = ?')
      shpParams.push(shipment.id)
    }

    if (shpConds.length > 0) {
      await pool.query(
        `UPDATE shipments SET ${shpSetSql} WHERE ${shpConds.join(' OR ')}`,
        shpParams
      )
    }
  } catch (err) {
    console.warn('[Remote DB Sync Related Tables Warning]:', err.message)
  }
}

/**
 * Directly update customer assignment for a shipment in remote Hostinger MySQL (AWBENTRY, booking_requests, shipments).
 */
export async function syncCustomerAssignmentToRemoteDb(shipment) {
  try {
    const pool = getRemotePool()
    if (!pool) return { success: false, message: 'Remote DB disabled' }

    const trackingNumber = shipment.tracking_number || shipment.order_id || shipment.request_awb || ''
    const awbNo = parseInt(String(trackingNumber).replace(/\D/g, '')) || 0
    const isWalkin = shipment.customer_type === 'walkin' || (!shipment.customer_id && !shipment.customer_name)
    
    let custCode = 'W001'
    let custName = 'WALKING CUSTOMER'
    let custId = null

    if (!isWalkin && shipment.customer_id) {
      custId = parseInt(shipment.customer_id)
      custCode = String(custId)
      try {
        const [cRows] = await pool.query('SELECT id, name, company FROM tbl_customers WHERE id = ? LIMIT 1', [custId])
        if (cRows && cRows.length > 0) {
          custName = (cRows[0].name || cRows[0].company || shipment.customer_name || 'CUSTOMER').toUpperCase()
        } else {
          custName = (shipment.customer_name || 'CUSTOMER').toUpperCase()
        }
      } catch {
        custName = (shipment.customer_name || 'CUSTOMER').toUpperCase()
      }
    } else if (!isWalkin && shipment.customer_name) {
      custName = shipment.customer_name.toUpperCase()
    }

    // 1. Update AWBENTRY
    if (awbNo) {
      await pool.query(
        `UPDATE AWBENTRY SET CUSTCODE = ?, CUSTNAME = ? WHERE AWBNO = ? OR CAST(AWBNO AS CHAR) = ?`,
        [custCode, custName, awbNo, String(awbNo)]
      )
    }

    // 2. Update booking_requests and shipments
    await syncCustomerToRemoteRelatedTables(pool, shipment, awbNo, custCode, custName, isWalkin)

    console.log(`[Remote DB] Customer assignment updated for AWB ${awbNo}: CUSTCODE=${custCode}, CUSTNAME=${custName}`)
    return { success: true }
  } catch (err) {
    console.error('[Remote DB Customer Assignment Update Error]:', err.message)
    return { success: false, message: err.message }
  }
}



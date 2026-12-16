import fs from 'fs'
import path from 'path'
import { decrypt } from '../utils/encryption.js'
import { createAdapter } from '../courierAdapters/adapterRegistry.js'
import { parseCredentials } from '../courierAdapters/PacificAdapter.js'
import { isPaceVendor } from '../courierAdapters/PaceAdapter.js'
import { isAccountTrackmateVendor } from '../courierAdapters/AccountTrackmateAdapter.js'
import { query, execute } from '../config/db.js'

/**
 * Check if a shipment was already created in Pacific Express by querying their Tracking API.
 * Uses CustomerRefNo / order_id / tracking_number with both Reference ('R') and AWB ('A') modes.
 */
async function checkPacificRecovery(config, shipmentData) {
  try {
    const creds = parseCredentials(config.auth_credentials)
    const userId = creds.user_id || creds.username || creds.UserID || process.env.PACIFIC_LEGACY_USER_ID
    const password = creds.password || creds.Password || process.env.PACIFIC_LEGACY_PASSWORD
    if (!userId || !password) return null
    let trackingUrl = config.tracking_api_url || 'https://eship.pacificexp.net/api/v1/Tracking/Tracking'
    if (trackingUrl && !trackingUrl.startsWith('http://') && !trackingUrl.startsWith('https://')) {
      trackingUrl = `https://${trackingUrl}`
    }

    const identifiers = [
      shipmentData.tracking_number,
      shipmentData.order_id,
      shipmentData.reference_number
    ].filter(Boolean)

    for (const ref of identifiers) {
      for (const queryType of ['R', 'A']) {
        try {
          const res = await fetch(trackingUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              UserID: userId,
              Password: password,
              AWBNo: String(ref).trim(),
              Type: queryType
            }),
            signal: AbortSignal.timeout(12000)
          })
          if (!res.ok) continue
          const rawText = await res.text().catch(() => '')
          const data = rawText ? JSON.parse(rawText) : null
          const resObj = data?.Response || data
          if (resObj && (resObj.ErrorCode === '0' || resObj.ResponseCode === 'RT01' || String(resObj.ErrorDisc || '').toLowerCase() === 'success')) {
            const tracking = (Array.isArray(resObj.Tracking) ? resObj.Tracking[0] : resObj.Tracking) || {}
            const primaryAwb = tracking.AWBNo || tracking.AwbNo || tracking.awbNo || ref
            const secondaryAwb = tracking.VendorAWBNo2 || tracking.VendorAWBNo1 || tracking.VendorAWBNo || ''
            if (primaryAwb) {
              return {
                recovered: true,
                awbNumber: primaryAwb,
                forwardingNumber: secondaryAwb,
                trackingUrl: `https://eship.pacificexp.net/`
              }
            }
          }
        } catch (e) {
          // ignore and continue
        }
      }
    }
  } catch (err) {
    console.error('[checkPacificRecovery] Error:', err.message)
  }
  return { recovered: false }
}

/**
 * Vendor API Push Service
 * 
 * Handles:
 * 1. Adapter-based pipeline: authenticate → build payload → send → parse
 * 2. Legacy template-based functions (kept for backward compat)
 * 3. API logging
 * 4. Shipment record updates with vendor response data
 */

/**
 * Internal shipment field keys → human-readable labels
 * Used for field mapping suggestions in the frontend
 */
export const INTERNAL_FIELDS = [
  // Shipment
  { key: 'tracking_number', label: 'Tracking Number (Our AWB)', group: 'Shipment' },
  { key: 'reference_number', label: 'Reference Number (Our AWB)', group: 'Shipment' },
  { key: 'order_id', label: 'Order ID', group: 'Shipment' },
  { key: 'order_reference', label: 'Order Reference', group: 'Shipment' },
  { key: 'package_type', label: 'Package Type (DOX/SPX)', group: 'Shipment' },
  { key: 'weight', label: 'Weight (kg)', group: 'Shipment' },
  { key: 'length', label: 'Length (cm)', group: 'Shipment' },
  { key: 'breadth', label: 'Width (cm)', group: 'Shipment' },
  { key: 'height', label: 'Height (cm)', group: 'Shipment' },
  { key: 'no_of_pieces', label: 'No. of Pieces', group: 'Shipment' },
  { key: 'declared_value', label: 'Declared Value', group: 'Shipment' },
  { key: 'content_description', label: 'Content Description', group: 'Shipment' },
  { key: 'remarks', label: 'Remarks', group: 'Shipment' },
  { key: 'payment_mode', label: 'Payment Mode', group: 'Shipment' },
  { key: 'shipping_charge', label: 'Shipping Charge', group: 'Shipment' },
  { key: 'total_amount', label: 'Total Amount', group: 'Shipment' },
  { key: 'booking_date', label: 'Booking Date (YYYY-MM-DD)', group: 'Shipment' },
  { key: 'booking_time', label: 'Booking Time (HH:MM:SS)', group: 'Shipment' },
  { key: 'service_code', label: 'Service Code', group: 'Shipment' },

  // Sender
  { key: 'sender_name', label: 'Sender Name', group: 'Sender' },
  { key: 'sender_company', label: 'Sender Company', group: 'Sender' },
  { key: 'sender_email', label: 'Sender Email', group: 'Sender' },
  { key: 'sender_phone', label: 'Sender Phone', group: 'Sender' },
  { key: 'sender_address', label: 'Sender Address Line 1', group: 'Sender' },
  { key: 'sender_address_2', label: 'Sender Address Line 2', group: 'Sender' },
  { key: 'sender_address_3', label: 'Sender Address Line 3', group: 'Sender' },
  { key: 'sender_city', label: 'Sender City', group: 'Sender' },
  { key: 'sender_state', label: 'Sender State', group: 'Sender' },
  { key: 'sender_country', label: 'Sender Country Code', group: 'Sender' },
  { key: 'sender_pincode', label: 'Sender Pincode', group: 'Sender' },
  { key: 'sender_gstin_type', label: 'Sender GSTIN Type', group: 'Sender' },
  { key: 'sender_gstin_no', label: 'Sender GSTIN Number', group: 'Sender' },

  // Receiver
  { key: 'receiver_name', label: 'Receiver Name', group: 'Receiver' },
  { key: 'receiver_company', label: 'Receiver Company', group: 'Receiver' },
  { key: 'receiver_email', label: 'Receiver Email', group: 'Receiver' },
  { key: 'receiver_phone', label: 'Receiver Phone', group: 'Receiver' },
  { key: 'receiver_address', label: 'Receiver Address Line 1', group: 'Receiver' },
  { key: 'receiver_address_2', label: 'Receiver Address Line 2', group: 'Receiver' },
  { key: 'receiver_address_3', label: 'Receiver Address Line 3', group: 'Receiver' },
  { key: 'receiver_city', label: 'Receiver City', group: 'Receiver' },
  { key: 'receiver_state', label: 'Receiver State', group: 'Receiver' },
  { key: 'receiver_country', label: 'Receiver Country Code', group: 'Receiver' },
  { key: 'receiver_pincode', label: 'Receiver Pincode', group: 'Receiver' },
  { key: 'receiver_gstin_type', label: 'Receiver GSTIN Type', group: 'Receiver' },
  { key: 'receiver_gstin_no', label: 'Receiver GSTIN Number', group: 'Receiver' },

  // Invoice
  { key: 'invoice_no', label: 'Invoice Number', group: 'Invoice' },
  { key: 'invoice_date', label: 'Invoice Date', group: 'Invoice' },
  { key: 'invoice_currency', label: 'Invoice Currency', group: 'Invoice' },
  { key: 'invoice_amount', label: 'Invoice Amount', group: 'Invoice' },
  { key: 'hs_code', label: 'HS Code', group: 'Invoice' },
  { key: 'terms_of_trade', label: 'Terms of Trade', group: 'Invoice' },
  { key: 'export_reason', label: 'Export Reason', group: 'Invoice' },
]

// ─── 1. Primary Pipeline — Adapter-based ───

/**
 * Push a shipment to a vendor API using the adapter pipeline.
 * This is the primary function called during booking creation.
 * 
 * 1. Fetches vendor config from DB
 * 2. Creates the appropriate adapter
 * 3. Authenticates → builds payload → sends request → parses response
 * 4. Logs the attempt to vendor_api_push_logs
 * 5. Updates the shipment row with vendor response data
 * 
 * @param {string} vendorConfigId — ID of the vendor_api_configs row
 * @param {string} shipmentId — ID of the shipments row
 * @param {Object} shipmentData — Flat object of shipment field values
 * @returns {Object} { success, awbNumber, trackingUrl, labelUrl, error, ... }
 */
export async function pushShipmentToVendor(vendorConfigId, shipmentId, shipmentData) {
  let config = null
  let requestPayload = null
  let responseStatus = 0
  let responseBody = null

  try {
    // Step 1: Fetch vendor config
    const configRows = await query(
      'SELECT * FROM vendor_api_configs WHERE id = ?',
      [vendorConfigId]
    )

    if (configRows.length === 0) throw new Error('Vendor config not found')
    config = configRows[0]

    if (!config.is_active) {
      throw new Error('Vendor API is currently inactive')
    }

    // Validate that content or invoice item is present before pushing
    let invItems = []
    if (shipmentData?.invoice_items) {
      try {
        invItems = typeof shipmentData.invoice_items === 'string' ? JSON.parse(shipmentData.invoice_items) : shipmentData.invoice_items
      } catch {}
    }
    const hasContent = Boolean(shipmentData?.content_description && shipmentData.content_description.trim() && !['general goods', 'items / goods inside', 'goods'].includes(shipmentData.content_description.trim().toLowerCase()))
    const hasItem = Array.isArray(invItems) && invItems.some(i => (i.description && i.description.trim()) || (parseFloat(i.quantity) > 0))
    if (!hasContent && !hasItem) {
      throw new Error('Cannot push to vendor API: Content description or invoice item is required')
    }

    // Step 2: Create adapter
    const adapter = createAdapter(config)

    // Step 3: Authenticate
    const authContext = await adapter.authenticate()

    // Step 4: Build payload
    const payload = adapter.buildPayload(shipmentData, authContext)
    requestPayload = isPaceVendor(config) ? { ...payload, Password: '[redacted]' } : payload

    // Step 5: Build headers
    const headers = adapter.buildHeaders(authContext)

    // Step 6: Send request
    const response = await fetch(adapter.getShipmentUrl(), {
      method: adapter.getHttpMethod(),
      headers,
      body: JSON.stringify(payload),
      ...(isAccountTrackmateVendor(config) && { redirect: 'error' }),
      signal: AbortSignal.timeout(90000)
    })

    responseStatus = response.status
    const rawText = await response.text().catch(() => '')
    try {
      responseBody = rawText ? JSON.parse(rawText) : {}
    } catch {
      responseBody = { message: rawText, raw: rawText }
    }

    // Step 7: Parse response
    const parsed = adapter.parseResponse(responseBody)
    if (responseStatus >= 400) {
      parsed.success = false
      if (!parsed.errorMessage) {
        parsed.errorMessage = responseBody?.message || responseBody?.error || (rawText ? String(rawText).slice(0, 300) : `HTTP ${responseStatus} Error`)
      }
    }

    // Check Pacific recovery if API returned duplicate or failure
    const isPacific = (config?.vendor_code || '').toLowerCase().includes('pacific') || (config?.name || '').toLowerCase().includes('pacific')
    if (!parsed.success && isPacific && /duplicate|already|exists|generated/i.test(parsed.errorMessage || '')) {
      console.log('[pushShipmentToVendor] Pacific returned duplicate/already exists. Checking Pacific Tracking recovery...')
      const recovery = await checkPacificRecovery(config, shipmentData)
      if (recovery.recovered && recovery.awbNumber) {
        console.log(`[pushShipmentToVendor] ✅ Successfully recovered shipment from Pacific! AWB: ${recovery.awbNumber}`)
        parsed.success = true
        parsed.awbNumber = recovery.awbNumber
        parsed.forwardingNumber = recovery.forwardingNumber || parsed.forwardingNumber
        parsed.trackingUrl = recovery.trackingUrl || parsed.trackingUrl
        parsed.errorMessage = null
      }
    }

    // Step 8: Log the push attempt
    await _logPushAttempt({
      vendorConfigId,
      shipmentId,
      requestUrl: adapter.getShipmentUrl(),
      requestPayload,
      responseStatus,
      responseBody,
      trackingNumber: parsed.awbNumber,
      status: parsed.success ? 'success' : 'failed',
      errorMessage: parsed.errorMessage
    })

    // Step 9: Update shipment with vendor response
    const invoiceUrl = parsed.invoiceUrl || parsed.performaUrl || ''
    const shipmentVendorUpdates = {
      vendor_awb_number: parsed.awbNumber,
      vendor_tracking_url: parsed.trackingUrl,
      vendor_label_url: parsed.labelUrl || parsed.shipperCopyUrl || '',
      vendor_push_status: parsed.success ? 'success' : 'failed',
      vendor_raw_response: JSON.stringify(responseBody)
    }

    if (invoiceUrl) {
      shipmentVendorUpdates.vendor_invoice_url = invoiceUrl
    }
    if (parsed.boxLabelUrl) {
      shipmentVendorUpdates.vendor_box_label_url = parsed.boxLabelUrl
    }
    if (parsed.shipperCopyUrl) {
      shipmentVendorUpdates.vendor_shipper_copy_url = parsed.shipperCopyUrl
    }

    if (parsed.forwardingNumber) {
      shipmentVendorUpdates.vendor_awb_number_2 = parsed.forwardingNumber
      shipmentVendorUpdates.forwarding_no = parsed.forwardingNumber
    }
    if (parsed.secondaryCarrier) {
      shipmentVendorUpdates.secondary_carrier = parsed.secondaryCarrier
    }

    await _updateShipmentVendorData(shipmentId, shipmentVendorUpdates)

    // Schedule background tracking syncs (at 15s and 60s) to capture forwarding numbers generated asynchronously
    if (parsed.success && shipmentId) {
      setTimeout(() => {
        import('./trackingSync.service.js').then(m => m.syncShipmentTracking(shipmentId)).catch(() => {})
      }, 15000)
      setTimeout(() => {
        import('./trackingSync.service.js').then(m => m.syncShipmentTracking(shipmentId)).catch(() => {})
      }, 60000)
    }

    // Step 10: Update vendor config last push info
    await execute(
      `UPDATE vendor_api_configs 
       SET last_push_status = ?, last_push_at = NOW(), last_push_response = ?
       WHERE id = ?`,
      [
        parsed.success ? 'success' : 'failed',
        JSON.stringify(responseBody),
        vendorConfigId
      ]
    )

    return {
      success: parsed.success,
      awbNumber: parsed.awbNumber,
      forwardingNumber: parsed.forwardingNumber || '',
      secondaryCarrier: parsed.secondaryCarrier || '',
      trackingUrl: parsed.trackingUrl,
      labelUrl: parsed.labelUrl,
      invoiceUrl: invoiceUrl || parsed.performaUrl || '',
      performaUrl: invoiceUrl || parsed.performaUrl || '',
      shipperCopyUrl: parsed.shipperCopyUrl || '',
      boxLabelUrl: parsed.boxLabelUrl || '',
      requestPayload,
      responseStatus,
      responseBody,
      error: parsed.errorMessage || null
    }

  } catch (error) {
    const isPacific = (config?.vendor_code || '').toLowerCase().includes('pacific') || (config?.name || '').toLowerCase().includes('pacific')
    const isTimeout = error.name === 'AbortError' || /timeout|aborted|ETIMEDOUT|ECONNRESET/i.test(error.message || '')

    if (isPacific && isTimeout) {
      console.log(`[pushShipmentToVendor] ⚠️ Pacific push timed out/aborted. Checking if Pacific created shipment anyway...`)
      const recovery = await checkPacificRecovery(config, shipmentData)
      if (recovery.recovered && recovery.awbNumber) {
        console.log(`[pushShipmentToVendor] ✅ Successfully recovered shipment from Pacific after timeout! AWB: ${recovery.awbNumber}`)

        await _logPushAttempt({
          vendorConfigId,
          shipmentId,
          requestUrl: config?.shipment_api_url || '',
          requestPayload,
          responseStatus: 200,
          responseBody: { recovered: true, note: 'Recovered via Pacific tracking after push timeout', ...recovery },
          trackingNumber: recovery.awbNumber,
          status: 'success',
          errorMessage: null
        })

        const shipmentVendorUpdates = {
          vendor_awb_number: recovery.awbNumber,
          vendor_tracking_url: recovery.trackingUrl,
          vendor_push_status: 'success',
          vendor_raw_response: JSON.stringify({ recovered: true, ...recovery })
        }
        if (recovery.forwardingNumber) {
          shipmentVendorUpdates.vendor_awb_number_2 = recovery.forwardingNumber
          shipmentVendorUpdates.forwarding_no = recovery.forwardingNumber
        }

        if (shipmentId) {
          await _updateShipmentVendorData(shipmentId, shipmentVendorUpdates)
        }

        return {
          success: true,
          awbNumber: recovery.awbNumber,
          forwardingNumber: recovery.forwardingNumber || '',
          secondaryCarrier: '',
          trackingUrl: recovery.trackingUrl,
          labelUrl: '',
          requestPayload,
          responseStatus: 200,
          responseBody: { recovered: true, ...recovery },
          error: null
        }
      }
    }

    // Log failure
    await _logPushAttempt({
      vendorConfigId,
      shipmentId,
      requestUrl: config?.shipment_api_url || '',
      requestPayload,
      responseStatus,
      responseBody,
      trackingNumber: '',
      status: 'failed',
      errorMessage: error.message
    })

    // Update shipment push status
    if (shipmentId) {
      await _updateShipmentVendorData(shipmentId, {
        vendor_push_status: 'failed',
        vendor_raw_response: JSON.stringify({ error: error.message })
      })
    }

    return {
      success: false,
      awbNumber: '',
      trackingUrl: '',
      labelUrl: '',
      requestPayload,
      responseStatus,
      responseBody,
      error: error.message
    }
  }
}


// ─── 2. Authentication (standalone) ───

/**
 * Authenticate with a vendor API (used for test connection).
 * Uses the adapter pipeline.
 */
export async function authenticateVendor(config) {
  const adapter = createAdapter(config)
  const authContext = await adapter.authenticate()
  return authContext?.token || null
}


// ─── 3. Legacy Template Functions (backward compat for pushTestData) ───

/**
 * Full pipeline using direct template engine (legacy).
 * Kept for the pushTestData endpoint which doesn't have a shipment ID.
 */
export async function pushToVendorApi(config, shipmentData) {
  try {
    const adapter = createAdapter(config)

    // Authenticate
    const authContext = await adapter.authenticate()

    // Build payload
    const payload = adapter.buildPayload(shipmentData, authContext)

    // Build headers
    const headers = adapter.buildHeaders(authContext)

    // Send request
    const response = await fetch(adapter.getShipmentUrl(), {
      method: adapter.getHttpMethod(),
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    })

    const responseBody = await response.json().catch(() => ({}))

    // Parse response
    const parsed = adapter.parseResponse(responseBody)

    return {
      success: parsed.success,
      trackingNumber: parsed.awbNumber,
      requestPayload: isPaceVendor(config) ? { ...payload, Password: '[redacted]' } : payload,
      responseStatus: response.status,
      responseBody,
      error: parsed.errorMessage || null
    }
  } catch (error) {
    return {
      success: false,
      trackingNumber: '',
      requestPayload: null,
      responseStatus: 0,
      responseBody: null,
      error: error.message
    }
  }
}


// ─── 4. Utility Functions ───

/**
 * Extract all field paths from a JSON object (for the field mapping UI).
 * Returns flat paths like ["ShipperName", "Dimensions[].ActualWeight", etc.]
 */
export function extractFieldPaths(obj, prefix = '') {
  const paths = []

  for (const [key, value] of Object.entries(obj || {})) {
    const currentPath = prefix ? `${prefix}.${key}` : key

    if (Array.isArray(value)) {
      if (value.length > 0 && typeof value[0] === 'object') {
        const childPaths = extractFieldPaths(value[0], `${currentPath}[]`)
        paths.push(...childPaths)
      } else {
        paths.push(currentPath)
      }
    } else if (value !== null && typeof value === 'object') {
      const childPaths = extractFieldPaths(value, currentPath)
      paths.push(...childPaths)
    } else {
      paths.push(currentPath)
    }
  }

  return paths
}


// ─── Private Helpers ───

async function _logPushAttempt({ vendorConfigId, shipmentId, requestUrl, requestPayload, responseStatus, responseBody, trackingNumber, status, errorMessage }) {
  try {
    await execute(
      `INSERT INTO vendor_api_push_logs 
       (vendor_config_id, shipment_id, request_url, request_payload, response_status, response_body, tracking_number_received, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        vendorConfigId || null,
        shipmentId || null,
        requestUrl || '',
        JSON.stringify(requestPayload || {}),
        responseStatus || 0,
        JSON.stringify(responseBody || {}),
        trackingNumber || '',
        status || 'failed',
        errorMessage || ''
      ]
    )
  } catch (logError) {
    console.error('Failed to log push attempt:', logError.message)
  }
}

async function _updateShipmentVendorData(shipmentId, updateData) {
  try {
    if (!shipmentId) return

    // Ensure long base64 strings don't crash VARCHAR columns by saving them to disk first
    for (const [k, v] of Object.entries(updateData)) {
      if (typeof v === 'string' && v.startsWith('data:application/pdf;base64,') && v.length > 500) {
        try {
          const subDir = k.includes('invoice') ? 'vendor_invoices' : 'vendor_labels'
          const uploadsDir = path.resolve(process.cwd(), 'uploads', subDir)
          if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true })
          const fName = `${k}_${shipmentId}_${Date.now()}.pdf`
          fs.writeFileSync(path.join(uploadsDir, fName), Buffer.from(v.replace(/^data:application\/pdf;base64,/, ''), 'base64'))
          updateData[k] = `/uploads/${subDir}/${fName}`
        } catch {}
      }
    }

    const setClauses = []
    const values = []

    for (const [key, value] of Object.entries(updateData)) {
      setClauses.push(`${key} = ?`)
      values.push(value)
    }

    values.push(shipmentId)

    await execute(
      `UPDATE shipments SET ${setClauses.join(', ')} WHERE id = ?`,
      values
    )
  } catch (updateError) {
    console.error('Failed to update shipment vendor data:', updateError.message)
    // Fallback: If newer columns failed (e.g. vendor_invoice_url not yet created in MySQL), update essential columns
    try {
      const coreKeys = ['vendor_awb_number', 'vendor_tracking_url', 'vendor_label_url', 'vendor_push_status', 'vendor_raw_response']
      const fallbackClauses = []
      const fallbackVals = []
      for (const k of coreKeys) {
        if (updateData[k] !== undefined) {
          fallbackClauses.push(`${k} = ?`)
          fallbackVals.push(updateData[k])
        }
      }
      if (fallbackClauses.length > 0) {
        fallbackVals.push(shipmentId)
        await execute(`UPDATE shipments SET ${fallbackClauses.join(', ')} WHERE id = ?`, fallbackVals)
      }
    } catch (fbErr) {
      console.error('Fallback shipment vendor update also failed:', fbErr.message)
    }
  }
}

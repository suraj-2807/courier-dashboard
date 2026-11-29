import BaseAdapter from './BaseAdapter.js'
import { decrypt } from '../utils/encryption.js'
import GenericAdapter from './GenericAdapter.js'
import fs from 'fs'
import path from 'path'

/**
 * FlySwiftAdapter — Adapter for FlySwift / Trackmate+ courier API.
 */
function parseCredentials(raw) {
  if (!raw) return {}
  if (typeof raw === 'object' && raw !== null) return raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.parse(trimmed)
      } catch (e) {}
    }
    try {
      const decrypted = decrypt(trimmed)
      if (decrypted) {
        return typeof decrypted === 'object' ? decrypted : JSON.parse(decrypted)
      }
    } catch (e) {}
    try {
      return JSON.parse(trimmed)
    } catch (e) {}
  }
  return {}
}

function toIsoCountryCode(val) {
  if (!val) return ''
  const clean = String(val).trim().toUpperCase()
  if (clean.length === 2) return clean
  if (clean === 'USA' || clean === 'UNITED STATES' || clean === 'UNITED STATES OF AMERICA') return 'US'
  if (clean === 'INDIA' || clean === 'IND') return 'IN'
  if (clean === 'UNITED KINGDOM' || clean === 'UK' || clean === 'GREAT BRITAIN') return 'GB'
  if (clean === 'CANADA' || clean === 'CAN') return 'CA'
  if (clean === 'AUSTRALIA' || clean === 'AUS') return 'AU'
  if (clean === 'UNITED ARAB EMIRATES' || clean === 'UAE' || clean === 'DUBAI') return 'AE'
  if (clean === 'GERMANY' || clean === 'DEU') return 'DE'
  if (clean === 'FRANCE' || clean === 'FRA') return 'FR'
  if (clean === 'JAPAN' || clean === 'JPN') return 'JP'
  if (clean === 'SINGAPORE' || clean === 'SGP') return 'SG'
  return clean.slice(0, 2)
}

export function findAwbInObject(obj, depth = 0) {
  if (!obj || depth > 5) return ''

  if (typeof obj === 'string' || typeof obj === 'number') {
    const str = String(obj).trim()
    if (str.length >= 3 && !str.includes('{') && !str.includes('<') && str !== 'true' && str !== 'false' && str !== 'null' && str !== 'undefined') {
      return str
    }
    return ''
  }

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findAwbInObject(item, depth + 1)
      if (found) return found
    }
    return ''
  }

  if (typeof obj === 'object') {
    // 1. Direct FlySwift / Trackmate keys
    if (obj.data && typeof obj.data === 'object') {
      const dataAwb = obj.data.awb_no || obj.data.entry_number || obj.data.forwording_no || obj.data.docket_id || obj.data.awb_number || obj.data.tracking_number || obj.data.docket_no
      if (dataAwb) return String(dataAwb).trim()
    }

    // 2. Direct priority keys on current object
    const priorityKeys = [
      'awb_no', 'awb_number', 'awbNumber', 'awb', 'tracking_number', 'tracking_no', 'trackingNumber',
      'entry_number', 'docket_no', 'docket_number', 'docketNo', 'docket_id', 'docket', 'forwording_no', 'forwarding_no',
      'waybill_no', 'waybill', 'airwaybill_no', 'tracking_id', 'reference_no', 'ref_no'
    ]

    for (const key of priorityKeys) {
      if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
        const val = findAwbInObject(obj[key], depth + 1)
        if (val) return val
      }
    }

    // 3. Known envelope objects like data, result, response, payload, shipment, etc.
    const envelopeKeys = ['data', 'result', 'response', 'payload', 'shipment', 'output', 'body', 'data_response']
    for (const envKey of envelopeKeys) {
      if (obj[envKey] && typeof obj[envKey] === 'object') {
        const val = findAwbInObject(obj[envKey], depth + 1)
        if (val) return val
      }
    }

    // 4. Any key matching tracking, docket, awb, waybill, or ref
    for (const [k, v] of Object.entries(obj)) {
      if (/tracking|docket|awb|waybill|forwarding|forwording/i.test(k) && v !== undefined && v !== null && v !== '') {
        const val = findAwbInObject(v, depth + 1)
        if (val) return val
      }
    }
  }

  return ''
}

export default class FlySwiftAdapter extends BaseAdapter {

  async authenticate() {
    if (!this.config.auth_url) {
      throw new Error('FlySwift: Auth URL (get_token endpoint) is required')
    }

    const credentials = parseCredentials(this.config.auth_credentials)

    const companyIdRaw = credentials.company_code || credentials.company_id
    let companyId = null
    if (companyIdRaw !== undefined && companyIdRaw !== null && companyIdRaw !== '') {
      const parsed = parseInt(companyIdRaw, 10)
      companyId = isNaN(parsed) ? companyIdRaw : parsed
    }

    const authPayload = {
      company_id: companyId,
      email: credentials.username || credentials.user_id || credentials.email || '',
      password: credentials.password || ''
    }

    const headers = {
      'Content-Type': 'application/json'
    }

    if (this.config.headers_template && Object.keys(this.config.headers_template).length > 0) {
      Object.assign(headers, this.config.headers_template)
    }

    const response = await fetch(this.config.auth_url, {
      method: 'POST',
      headers,
      body: JSON.stringify(authPayload)
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`FlySwift Auth failed (${response.status}): ${errorText}`)
    }

    const data = await response.json()
    const token = data?.data?.token || data?.token || data?.jwt
    const customerId = data?.data?.customer_id || data?.customer_id || credentials.customer_id

    if (!token) {
      throw new Error(`FlySwift Auth failed: No token returned in response (${JSON.stringify(data)})`)
    }

    return {
      token,
      customerId,
      rawAuthResponse: data
    }
  }

  getShipmentUrl() {
    return this.config.shipment_api_url
  }

  getHttpMethod() {
    return this.config.shipment_api_method || 'POST'
  }

  buildHeaders(authContext) {
    const headers = {
      'Content-Type': 'application/json'
    }

    if (authContext && authContext.token) {
      headers['Authorization'] = `Bearer ${authContext.token}`
    }

    if (this.config.headers_template && Object.keys(this.config.headers_template).length > 0) {
      Object.assign(headers, this.config.headers_template)
    }

    return headers
  }

  buildPayload(shipmentData, authContext) {
    const bookingDate = shipmentData.booking_date || new Date().toISOString().split('T')[0]
    const bookingTime = shipmentData.booking_time || new Date().toTimeString().split(' ')[0]
    const pcs = String(parseInt(shipmentData.no_of_pieces) || 1)
    const weight = parseFloat(shipmentData.weight) || 0.5
    const declaredValue = parseFloat(shipmentData.declared_value) || parseFloat(shipmentData.total_amount) || 100
    const invoiceNo = shipmentData.invoice_no || shipmentData.order_id || ''
    const invoiceDate = shipmentData.invoice_date || bookingDate

    const originCode = shipmentData.origin_code || toIsoCountryCode(shipmentData.sender_country) || 'IN'
    const destCode = shipmentData.destination_code || toIsoCountryCode(shipmentData.receiver_country || shipmentData.buyer_country_code || shipmentData.buyer_destination_code) || ''

    // Parse parcels for multi-box dimensions
    let parcelsList = []
    if (shipmentData.parcels) {
      try {
        parcelsList = typeof shipmentData.parcels === 'string' ? JSON.parse(shipmentData.parcels) : shipmentData.parcels
      } catch {}
    }
    if (!Array.isArray(parcelsList)) parcelsList = []

    // Build docket_items array from shipment dimensions (or parcels if multi-box)
    const docketItems = []
    const numPieces = parseInt(shipmentData.no_of_pieces) || (parcelsList.length > 0 ? parcelsList.length : 1)
    const totalActualWeight = parcelsList.length > 0
      ? parcelsList.reduce((sum, p) => sum + (parseFloat(p.weight) || 0), 0)
      : weight
    const perPieceWeight = String(numPieces > 0 ? (Math.round((totalActualWeight / numPieces) * 1000) / 1000) : totalActualWeight)

    if (parcelsList.length > 0) {
      parcelsList.forEach((p, idx) => {
        const pLength = (p.length !== undefined && p.length !== null && p.length !== '') ? (parseFloat(p.length) || 0) : (parseFloat(shipmentData.length) || 0)
        const pWidth = (p.breadth !== undefined && p.breadth !== null && p.breadth !== '') ? (parseFloat(p.breadth) || 0) : ((p.width !== undefined && p.width !== null && p.width !== '') ? (parseFloat(p.width) || 0) : (parseFloat(shipmentData.breadth) || 0))
        const pHeight = (p.height !== undefined && p.height !== null && p.height !== '') ? (parseFloat(p.height) || 0) : (parseFloat(shipmentData.height) || 0)
        docketItems.push({
          actual_weight: String(parseFloat(p.weight) || perPieceWeight || 0.5),
          length: String(pLength),
          width: String(pWidth),
          height: String(pHeight),
          number_of_boxes: String(p.number_of_boxes || '1')
        })
      })
    } else {
      for (let i = 0; i < numPieces; i++) {
        docketItems.push({
          actual_weight: perPieceWeight,
          length: String(parseFloat(shipmentData.length) || 0),
          width: String(parseFloat(shipmentData.breadth) || 0),
          height: String(parseFloat(shipmentData.height) || 0),
          number_of_boxes: '1'
        })
      }
    }

    // Parse invoice items for free_form_line_items
    let invoiceItemsList = []
    if (shipmentData.invoice_items) {
      try {
        invoiceItemsList = typeof shipmentData.invoice_items === 'string' ? JSON.parse(shipmentData.invoice_items) : shipmentData.invoice_items
      } catch {}
    }
    if (!Array.isArray(invoiceItemsList)) invoiceItemsList = []

    const itemDescriptions = invoiceItemsList.map(item => item.description).filter(Boolean)
    const derivedContent = itemDescriptions.length > 0 ? itemDescriptions.join(', ') : ''
    
    // Resolve exact content description
    let contentDescription = ''
    if (shipmentData.content_description && !['general goods', 'items / goods inside', 'goods'].includes(shipmentData.content_description.trim().toLowerCase())) {
      contentDescription = shipmentData.content_description.trim()
    } else if (derivedContent) {
      contentDescription = derivedContent
    } else if (shipmentData.content_description) {
      contentDescription = shipmentData.content_description.trim()
    } else {
      contentDescription = ''
    }

    // Build free_form_line_items (required by FlySwift for invoice)
    const perItemValue = numPieces > 0 ? (Math.round((declaredValue / numPieces) * 100) / 100).toFixed(2) : declaredValue.toFixed(2)
    const freeFormLineItems = []

    if (invoiceItemsList.length > 0) {
      invoiceItemsList.forEach((item, idx) => {
        const qty = String(parseFloat(item.quantity) || 1)
        const unitRate = parseFloat(item.unit_rates || item.cost || item.rate || 0) || 0
        const totalItemAmount = parseFloat(item.amount) || (parseFloat(qty) * unitRate) || 0
        const rawUnitWeight = (item.unit_weight !== undefined && item.unit_weight !== null && String(item.unit_weight).trim() !== '') ? String(item.unit_weight).trim() : '00'
        const itemWeight = (rawUnitWeight === '0' || rawUnitWeight === '0.0' || rawUnitWeight === '0.00' || rawUnitWeight === '0.000' || rawUnitWeight === '') ? '00' : rawUnitWeight
        const boxNoClean = String(item.box_no || (idx + 1)).replace(/^box-?/i, '')

        freeFormLineItems.push({
          total: totalItemAmount > 0 ? totalItemAmount.toFixed(2) : (unitRate > 0 ? (unitRate * parseFloat(qty)).toFixed(2) : '0.00'),
          no_of_packages: qty,
          box_no: boxNoClean,
          rate: unitRate > 0 ? unitRate.toFixed(2) : (parseFloat(qty) > 0 && totalItemAmount > 0 ? (totalItemAmount / parseFloat(qty)).toFixed(2) : '0.00'),
          hscode: item.hs_code || item.hscode || shipmentData.hs_code || '',
          description: item.description || contentDescription || '',
          unit_of_measurement: item.unit_type || item.unit_of_measurement || 'Pc',
          unit_weight: itemWeight,
          igst_amount: item.igst_amount ? String(item.igst_amount) : '0.00'
        })
      })
    } else {
      for (let i = 0; i < numPieces; i++) {
        freeFormLineItems.push({
          total: perItemValue,
          no_of_packages: '1',
          box_no: String(i + 1),
          rate: perItemValue,
          hscode: shipmentData.hs_code || '',
          description: contentDescription || '',
          unit_of_measurement: 'Pc',
          unit_weight: '00',
          igst_amount: '0.00'
        })
      }
    }

    const resolvedService = String(shipmentData.service || shipmentData.service_code || shipmentData.api_service_code || shipmentData.dhl_service || 'STANDARD').trim() || 'STANDARD'
    const resolvedNote = String(shipmentData.invoice_note || shipmentData.note || shipmentData.remarks || contentDescription || 'Commercial Goods').trim() || 'Commercial Goods'
    const resolvedInvoiceType = String(shipmentData.invoice_type || 'INVOICE').trim() || 'INVOICE'

    const vendorCode = String(
      this.config?.vendor_code ||
      shipmentData.vendor_code ||
      shipmentData.api_vendor_code ||
      this.config?.name ||
      ''
    ).trim().toLowerCase()
    const isImperial = vendorCode.includes('imperial')

    // Resolve free_form_invoice_type_id (integer required if new_docket_free_form_invoice is 1)
    let invoiceTypeId = isImperial ? 123 : 1
    if (shipmentData.free_form_invoice_type_id !== undefined && shipmentData.free_form_invoice_type_id !== null && String(shipmentData.free_form_invoice_type_id).trim() !== '') {
      const parsed = parseInt(shipmentData.free_form_invoice_type_id, 10)
      if (!isNaN(parsed)) invoiceTypeId = parsed
    } else if (shipmentData.invoice_type_id !== undefined && shipmentData.invoice_type_id !== null && String(shipmentData.invoice_type_id).trim() !== '') {
      const parsed = parseInt(shipmentData.invoice_type_id, 10)
      if (!isNaN(parsed)) invoiceTypeId = parsed
    }

    // Resolve free_form_note_master_code (string: GIFT or SAMPLE - default: GIFT)
    let noteMasterCode = 'GIFT'
    const rawNote = String(shipmentData.free_form_note_master_code || shipmentData.export_reason || shipmentData.invoice_note || shipmentData.note || '').trim().toUpperCase()
    if (rawNote.includes('SAMPLE')) {
      noteMasterCode = 'SAMPLE'
    } else if (rawNote.includes('GIFT')) {
      noteMasterCode = 'GIFT'
    } else {
      noteMasterCode = 'GIFT'
    }

    const freeFormCurrency = shipmentData.free_form_currency || shipmentData.invoice_currency || 'INR'
    const termsOfTrade = shipmentData.terms_of_trade || (isImperial ? 'CIF' : 'FOB')

    // Document type resolution for KYC
    let rawDocType = shipmentData.sender_gstin_type || shipmentData.receiver_gstin_type || 'Aadhaar Number'
    if (/aadhar/i.test(rawDocType)) rawDocType = 'Aadhaar Number'
    if (/pan/i.test(rawDocType)) rawDocType = 'PAN Number'
    if (/passport/i.test(rawDocType)) rawDocType = 'Passport'
    if (/voter/i.test(rawDocType)) rawDocType = 'Voter ID'
    if (/gst/i.test(rawDocType)) rawDocType = 'GSTIN'
    const defaultDocType = rawDocType || 'Aadhaar Number'
    const defaultDocNo = shipmentData.sender_gstin_no || shipmentData.receiver_gstin_no || '123456781234'

    // Default FlySwift / ACX / Bhabani / Imperial create_docket payload structure
    const payload = {
      tracking_no: shipmentData.tracking_number || shipmentData.order_id || '',
      reference_name: shipmentData.sender_name || shipmentData.order_reference || '',
      origin_code: originCode,
      product_code: shipmentData.product_code || '',
      destination_code: destCode,
      booking_date: bookingDate,
      booking_time: bookingTime,
      pcs: pcs,
      shipment_value: String(declaredValue),
      shipment_value_currency: shipmentData.invoice_currency || 'INR',
      actual_weight: String(totalActualWeight),
      shipment_invoice_no: invoiceNo,
      shipment_invoice_date: invoiceDate,
      shipment_content: contentDescription,
      remark: shipmentData.remarks || contentDescription || 'Shipment',
      entry_type: shipmentData.entry_type !== undefined ? parseInt(shipmentData.entry_type, 10) : 2,
      new_docket_free_form_invoice: '1',
      free_form_invoice_type_id: invoiceTypeId,
      free_form_note_master_code: noteMasterCode,
      free_form_currency: freeFormCurrency,
      terms_of_trade: termsOfTrade,
      service: resolvedService,
      service_code: resolvedService,
      api_service_code: resolvedService,
      api_vendor_code: shipmentData.api_vendor_code || (isImperial ? 'IMPERIAL' : (shipmentData.vendor_code || '')),

      // Shipper (Sender)
      shipper_name: shipmentData.sender_name || '',
      shipper_company_name: shipmentData.sender_company || shipmentData.sender_name || '',
      shipper_contact_no: shipmentData.sender_phone || '',
      shipper_email: shipmentData.sender_email || '',
      shipper_address_line_1: shipmentData.sender_address || '',
      shipper_address_line_2: shipmentData.sender_address_2 || '',
      shipper_address_line_3: shipmentData.sender_address_3 || '',
      shipper_city: shipmentData.sender_city || '',
      shipper_state: shipmentData.sender_state || '',
      shipper_country: originCode,
      shipper_zip_code: shipmentData.sender_pincode || '',
      shipper_gstin_type: shipmentData.sender_gstin_type || defaultDocType,
      shipper_gstin_no: shipmentData.sender_gstin_no || defaultDocNo,

      // Consignee (Receiver)
      consignee_name: shipmentData.receiver_name || '',
      consignee_company_name: shipmentData.receiver_company || shipmentData.receiver_name || '',
      consignee_contact_no: shipmentData.receiver_phone || '',
      consignee_email: shipmentData.receiver_email || '',
      consignee_address_line_1: shipmentData.receiver_address || '',
      consignee_address_line_2: shipmentData.receiver_address_2 || '',
      consignee_address_line_3: shipmentData.receiver_address_3 || '',
      consignee_city: shipmentData.receiver_city || '',
      consignee_state: shipmentData.receiver_state || '',
      consignee_country: destCode,
      consignee_zip_code: shipmentData.receiver_pincode || '',
      consignee_gstin_type: shipmentData.receiver_gstin_type || '',
      consignee_gstin_no: shipmentData.receiver_gstin_no || '',

      // Pickup Address (same as sender by default)
      pickup_address_name: shipmentData.pickup_address_name || shipmentData.sender_name || '',
      pickup_address_code: shipmentData.pickup_address_code || shipmentData.sender_company || shipmentData.sender_name || '',
      pickup_address_contact_no: shipmentData.pickup_address_contact_no || shipmentData.sender_phone || '',
      pickup_address_email: shipmentData.pickup_address_email || shipmentData.sender_email || '',
      pickup_address_address_line_1: shipmentData.pickup_address_address_line_1 || shipmentData.sender_address || '',
      pickup_address_address_line_2: shipmentData.pickup_address_address_line_2 || shipmentData.sender_address_2 || '',
      pickup_address_address_line_3: shipmentData.pickup_address_address_line_3 || shipmentData.sender_address_3 || '',
      pickup_address_city: shipmentData.pickup_address_city || shipmentData.sender_city || '',
      pickup_address_state: shipmentData.pickup_address_state || shipmentData.sender_state || '',
      pickup_address_country: originCode,
      pickup_address_zip_code: shipmentData.pickup_address_zip_code || shipmentData.sender_pincode || '',
      pickup_address_gstin_type: shipmentData.pickup_address_gstin_type || shipmentData.sender_gstin_type || defaultDocType,
      pickup_address_gstin_no: shipmentData.pickup_address_gstin_no || shipmentData.sender_gstin_no || defaultDocNo,

      // DHL-specific fields
      dhl_otp: shipmentData.otp || shipmentData.dhl_otp || '',
      dhl_service: shipmentData.dhl_service || shipmentData.terms_of_trade || 'DDP',

      // Nested arrays
      docket_items: docketItems,
      free_form_line_items: freeFormLineItems,
      kyc_details: (() => {
        let rawType = shipmentData.sender_gstin_type || shipmentData.receiver_gstin_type || 'Aadhaar Number'
        if (/aadhar/i.test(rawType)) rawType = 'Aadhaar Number'
        if (/pan/i.test(rawType)) rawType = 'PAN Number'
        if (/passport/i.test(rawType)) rawType = 'Passport'
        if (/voter/i.test(rawType)) rawType = 'Voter ID'
        if (/gst/i.test(rawType)) rawType = 'GSTIN'
        const defaultDocType = rawType || 'Aadhaar Number'
        const defaultDocNo = shipmentData.sender_gstin_no || shipmentData.receiver_gstin_no || '123456781234'

        const previewOrigin = 'https://purple-raccoon-753399.hostingersite.com'
        const baseUrl = (process.env.PUBLIC_APP_URL || process.env.APP_URL || previewOrigin).replace(/\/+$/, '')

        const resolveUrl = (rawUrl, fallbackFileName) => {
          if (!rawUrl) return `${baseUrl}/uploads/documents/${fallbackFileName}`
          const u = String(rawUrl).trim()
          if (u.startsWith(`${previewOrigin}/uploads/`)) {
            return `${baseUrl}${u.slice(previewOrigin.length)}`
          }
          if (u.startsWith('/')) {
            return `${baseUrl}${u}`
          }
          if (u.includes('admin.princeexp.com')) {
            return u.replace('https://admin.princeexp.com', baseUrl).replace('http://admin.princeexp.com', baseUrl)
          }
          if (u.includes('google.com/media')) {
            return `${baseUrl}/uploads/documents/${fallbackFileName}`
          }
          return u
        }

        const cleanDocType = defaultDocType.replace(/\s+/g, '_')
        const defaultName1 = shipmentData.kyc_doc_name || `${cleanDocType}_doc_1.jpg`
        const defaultName2 = shipmentData.kyc_doc_name_2 || `${cleanDocType}_doc_2.jpg`

        const file1Url = resolveUrl(shipmentData.kyc_file_url || shipmentData.kyc_file_1, 'default_kyc_front.jpg')
        const file2Url = resolveUrl(
          shipmentData.kyc_file_url_2 || shipmentData.kyc_file_2 || (shipmentData.kyc_file_url ? shipmentData.kyc_file_url : null),
          'default_kyc_back.jpg'
        )

        let inputDetails = shipmentData.kyc_details
        if (typeof inputDetails === 'string') {
          try {
            inputDetails = JSON.parse(inputDetails)
          } catch {}
        }

        let kycDocs = []
        if (Array.isArray(inputDetails) && inputDetails.length > 0) {
          kycDocs = inputDetails.map((item, idx) => ({
            document_type: (!item.document_type || item.document_type.toLowerCase() === 'kyc') ? defaultDocType : item.document_type,
            document_no: item.document_no || defaultDocNo,
            document_sub_type: item.document_sub_type || `doc_${idx + 1}`,
            document_name: item.document_name || (idx === 0 ? defaultName1 : defaultName2),
            file_path: resolveUrl(item.file_path, idx === 0 ? 'default_kyc_front.jpg' : 'default_kyc_back.jpg')
          }))
        }

        if (kycDocs.length === 0) {
          kycDocs.push({
            document_type: defaultDocType,
            document_no: defaultDocNo,
            document_sub_type: 'doc_1',
            document_name: defaultName1,
            file_path: file1Url
          })
        }

        // FlySwift API requires both doc_1 and doc_2
        if (kycDocs.length === 1) {
          kycDocs.push({
            document_type: kycDocs[0].document_type || defaultDocType,
            document_no: kycDocs[0].document_no || defaultDocNo,
            document_sub_type: 'doc_2',
            document_name: defaultName2,
            file_path: file2Url || kycDocs[0].file_path
          })
        }

        return kycDocs
      })(),
      multiple_invoice: (() => {
        if (Array.isArray(shipmentData.multiple_invoice) && shipmentData.multiple_invoice.length > 0) {
          return shipmentData.multiple_invoice
        }
        if (typeof shipmentData.multiple_invoice === 'string') {
          try {
            const parsed = JSON.parse(shipmentData.multiple_invoice)
            if (Array.isArray(parsed) && parsed.length > 0) return parsed
          } catch {}
        }
        const invoices = []
        if (invoiceNo) {
          invoices.push({
            mul_invoice_date: invoiceDate,
            mul_invoice_no: invoiceNo,
            mul_order_no: shipmentData.order_reference || shipmentData.order_id || '',
            mul_currecny: shipmentData.invoice_currency || 'INR',
            mul_invoice_amount: declaredValue > 0 ? declaredValue.toFixed(2) : '0.00',
            mul_eway_bill: shipmentData.eawb_no || ''
          })
        }
        return invoices
      })()
    }

    if (isImperial) {
      delete payload.service
      delete payload.service_code
      delete payload.invoice_type
      delete payload.note
      delete payload.invoice_note
    } else {
      payload.note = resolvedNote
      payload.invoice_note = resolvedNote
      payload.invoice_type = resolvedInvoiceType
    }

    if (authContext && authContext.customerId) {
      payload.customer_id = authContext.customerId
    }

    return payload
  }

  parseResponse(responseBody) {
    if (!responseBody || typeof responseBody !== 'object') {
      return {
        success: false,
        awbNumber: '',
        trackingUrl: '',
        labelUrl: '',
        errorMessage: 'Invalid or empty response from FlySwift'
      }
    }

    let success = false
    if (this.config.response_success_path) {
      const extracted = this.extractValueByPath(responseBody, this.config.response_success_path)
      if (this.config.response_success_value) {
        success = String(extracted) === String(this.config.response_success_value)
      } else {
        success = Boolean(extracted)
      }
    } else if (responseBody.success !== undefined) {
      success = Boolean(responseBody.success)
    } else if (responseBody.status === true || responseBody.status === 'success' || responseBody.code === 200) {
      success = true
    }

    let awbNumber = ''
    if (this.config.response_tracking_path) {
      awbNumber = this.extractValueByPath(responseBody, this.config.response_tracking_path) || ''
    }

    if (!awbNumber) {
      awbNumber = findAwbInObject(responseBody)
    }

    const trackingUrl = responseBody.data?.tracking_url || responseBody.tracking_url || ''
    let labelUrl = responseBody.data?.label_url || responseBody.label_url || ''

    // If labels array with base64 PDF is present, save the label to disk
    if (!labelUrl && Array.isArray(responseBody.labels) && responseBody.labels.length > 0) {
      const boxLabel = responseBody.labels.find(l => (l.filename && l.filename.includes('label')) || (l.filename && l.filename.includes('box'))) || responseBody.labels[0]
      if (boxLabel && boxLabel.label) {
        try {
          const uploadsDir = path.join(process.cwd(), 'uploads', 'vendor_labels')
          if (!fs.existsSync(uploadsDir)) {
            fs.mkdirSync(uploadsDir, { recursive: true })
          }
          const labelFileName = `vendor_label_${awbNumber || Date.now()}.pdf`
          const labelFilePath = path.join(uploadsDir, labelFileName)
          fs.writeFileSync(labelFilePath, Buffer.from(boxLabel.label, 'base64'))
          labelUrl = `/uploads/vendor_labels/${labelFileName}`
        } catch (labelErr) {
          console.error('Failed to save vendor label PDF:', labelErr.message)
        }
      }
    }

    // Extract forwarding number if already returned in booking response
    const respData = responseBody.data || responseBody
    let forwardingNumber = String(
      respData.forwarding_no || respData.forwording_no || respData.forwarding_awb || respData.vendor_awb_2 || respData.secondary_awb || ''
    ).trim()

    if (forwardingNumber === String(awbNumber).trim() || forwardingNumber === '0' || forwardingNumber === 'null' || forwardingNumber === 'undefined') {
      forwardingNumber = ''
    }

    let secondaryCarrier = String(respData.secondary_carrier || respData.forwarding_carrier || respData.carrier || '').trim()
    if (forwardingNumber && !secondaryCarrier) {
      if (/^1Z/i.test(forwardingNumber)) secondaryCarrier = 'UPS'
      else if (/^[0-9]{12}$/.test(forwardingNumber)) secondaryCarrier = 'FEDEX'
      else if (/^[0-9]{10}$/.test(forwardingNumber)) secondaryCarrier = 'DHL'
    }

    // Deep-extract error message from vendor response
    let errorMessage = ''
    if (!success) {
      const errorParts = []

      // Check configured response_error_path if available
      if (this.config && this.config.response_error_path) {
        const customErr = this.extractValueByPath(responseBody, this.config.response_error_path)
        if (customErr) {
          errorParts.push(typeof customErr === 'object' ? JSON.stringify(customErr) : String(customErr))
        }
      }

      // Check nested errors object (e.g. Bhabani/ITDServices: { message: "The given data was invalid.", errors: { consignee_email: ["..."] } })
      const errorObj = responseBody?.errors || responseBody?.data?.errors
      if (errorObj && typeof errorObj === 'object') {
        if (Array.isArray(errorObj)) {
          errorParts.push(...errorObj.map(e => typeof e === 'string' ? e : (e.message || e.msg || JSON.stringify(e))))
        } else {
          for (const [field, msgs] of Object.entries(errorObj)) {
            const readableField = field.replace(/_/g, ' ')
            if (Array.isArray(msgs)) {
              errorParts.push(...msgs.map(m => `${readableField}: ${m}`))
            } else if (typeof msgs === 'string') {
              errorParts.push(`${readableField}: ${msgs}`)
            } else if (typeof msgs === 'object' && msgs !== null) {
              errorParts.push(`${readableField}: ${JSON.stringify(msgs)}`)
            }
          }
        }
      }

      // Top-level message
      const topMsg = responseBody?.message || responseBody?.msg || responseBody?.error_description || responseBody?.error
      if (topMsg && typeof topMsg === 'string') {
        if (!errorParts.some(p => p.toLowerCase().includes(topMsg.toLowerCase()))) {
          errorParts.unshift(topMsg)
        }
      }

      if (errorParts.length > 0) {
        errorMessage = errorParts.join(' | ')
      } else {
        errorMessage = responseBody?.data?.message || responseBody?.data?.error || responseBody?.raw || 'Vendor API returned failure'
      }
    }

    return {
      success,
      awbNumber: String(awbNumber).trim(),
      forwardingNumber,
      secondaryCarrier,
      trackingUrl,
      labelUrl,
      errorMessage
    }
  }

  extractValueByPath(obj, pathStr) {
    if (!obj || !pathStr) return undefined
    const keys = pathStr.replace(/\[(\d+)\]/g, '.$1').split('.')
    let current = obj
    for (const key of keys) {
      if (current === null || current === undefined) return undefined
      current = current[key]
    }
    return current
  }
}

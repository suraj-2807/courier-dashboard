import { execute, query } from '../../config/db.js'
import { parseCredentials } from '../../courierAdapters/PacificAdapter.js'
import { collectVendorArtifacts, documentSummary, fetchPrintAwb, printAwbUrl } from '../../services/vendorArtifacts.service.js'

const pendingLookups = new Map()
const RECENT_LOOKUP_SECONDS = 300

async function loadShipmentArtifacts(id) {
  if (!/^[1-9][0-9]*$/.test(id)) return null
  const [shipment] = await query(
    `SELECT s.id, s.tracking_number, s.vendor_awb_number, s.vendor_raw_response, s.vendor_config_id,
            v.vendor_code, v.shipment_api_url, v.auth_credentials, v.is_active
       FROM shipments s LEFT JOIN vendor_api_configs v ON v.id = s.vendor_config_id
      WHERE s.id = ?`, [id]
  )
  if (!shipment) return null

  const awb = String(shipment.vendor_awb_number || '').trim()
  const url = awb ? printAwbUrl(shipment.vendor_code, shipment.shipment_api_url) : null
  const key = [shipment.id, shipment.vendor_config_id, awb]
  const [printout] = url ? await query(
    `SELECT response_json, TIMESTAMPDIFF(SECOND, fetched_at, NOW()) AS age_seconds
       FROM shipment_vendor_printouts WHERE shipment_id = ? AND vendor_config_id = ? AND vendor_awb_number = ?`, key
  ) : []
  return { shipment, awb, key, url, printout }
}

async function refreshPrintout({ shipment, awb, key, url, printout }) {
  const lookupKey = JSON.stringify(key)
  if (!pendingLookups.has(lookupKey)) {
    const lookup = (async () => {
      const next = await fetchPrintAwb(url, parseCredentials(shipment.auth_credentials), awb)
      const previous = typeof printout?.response_json === 'string'
        ? JSON.parse(printout.response_json) : printout?.response_json
      // A successful carrier lookup can temporarily omit documents or a number.
      const response = {
        ...previous,
        ...next,
        documents: next.documents.length ? next.documents : previous?.documents || []
      }
      await execute(
        `INSERT INTO shipment_vendor_printouts (shipment_id, vendor_config_id, vendor_awb_number, response_json)
         SELECT id, vendor_config_id, vendor_awb_number, ?
           FROM shipments WHERE id = ? AND vendor_config_id = ? AND vendor_awb_number = ?
         ON DUPLICATE KEY UPDATE response_json = VALUES(response_json), fetched_at = CURRENT_TIMESTAMP`,
        [JSON.stringify(response), ...key]
      )
      return response
    })().finally(() => pendingLookups.delete(lookupKey))
    pendingLookups.set(lookupKey, lookup)
  }
  return pendingLookups.get(lookupKey)
}

function availableArtifacts({ shipment, awb }, printResponse) {
  return collectVendorArtifacts(shipment.vendor_raw_response, printResponse, [awb, shipment.tracking_number])
}

export async function getVendorArtifacts(req, res) {
  try {
    const current = await loadShipmentArtifacts(req.params.id)
    if (!current) return res.status(404).json({ message: 'Booking not found.' })

    const canRefresh = Boolean(current.url && current.shipment.is_active)
    let response = current.printout?.response_json
    let warning
    if (canRefresh && (req.query.refresh === '1' || !current.printout || current.printout.age_seconds >= RECENT_LOOKUP_SECONDS)) {
      try {
        response = await refreshPrintout(current)
      } catch {
        warning = 'The carrier lookup failed. Any previously received documents and numbers are still available.'
      }
    }
    const { forwarding, documents } = availableArtifacts(current, response)
    res.set('Cache-Control', 'private, no-store')
    return res.json({ forwarding, documents: documents.map(documentSummary), canRefresh, warning })
  } catch (error) {
    console.error('Could not list vendor booking documents:', error.code || error.name)
    return res.status(500).json({ message: 'Vendor documents could not be loaded.' })
  }
}

export async function downloadVendorArtifact(req, res) {
  try {
    if (!/^[a-f0-9]{64}$/.test(req.params.documentId)) return res.status(404).json({ message: 'Document not found.' })
    const current = await loadShipmentArtifacts(req.params.id)
    if (!current) return res.status(404).json({ message: 'Booking not found.' })

    const { documents } = availableArtifacts(current, current.printout?.response_json)
    const document = documents.find(entry => entry.id === req.params.documentId)
    if (!document?.bytes) return res.status(404).json({ message: 'Document not found.' })
    res.set('Cache-Control', 'private, no-store')
    res.set('X-Content-Type-Options', 'nosniff')
    res.attachment(document.filename)
    res.type(document.mime)
    return res.send(document.bytes)
  } catch (error) {
    console.error('Could not download vendor booking document:', error.code || error.name)
    return res.status(500).json({ message: 'Vendor document could not be downloaded.' })
  }
}

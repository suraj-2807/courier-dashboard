import { isPaceVendor } from '../../courierAdapters/PaceAdapter.js'
import { isAccountTrackmateVendor } from '../../courierAdapters/AccountTrackmateAdapter.js'
import { query } from '../../config/db.js'
import { newestTrackingEventFirst } from './trackingEventTime.js'

export const BOOKED_STATUS = 'Shipment Booked & Order Created'
export const DISPATCHED_STATUS = 'Shipment Manifested & Dispatched from Origin Hub'

const originDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric'
})
const originTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true
})

export function formatOriginTime(epochSeconds) {
  const instant = Number(epochSeconds)
  if (!Number.isFinite(instant) || instant <= 0) return null
  const date = new Date(instant * 1000)
  if (!Number.isFinite(date.getTime())) return null
  return { date: originDate.format(date), time: originTime.format(date), eventTime: date.toISOString() }
}

export async function readOriginTracking({ shipmentId, awb, includeVendorAwb = false, paceOnly = false, vendorCode = '' }) {
  const byId = shipmentId != null
  const accountTrackmateOnly = isAccountTrackmateVendor(null, vendorCode)
  const matchVendorAwb = includeVendorAwb || paceOnly || accountTrackmateOnly
  const awbMatch = matchVendorAwb ? 's.tracking_number = ? OR s.order_id = ? OR s.vendor_awb_number = ?'
    : 's.tracking_number = ? OR s.order_id = ?'
  const awbParams = matchVendorAwb ? [awb, awb, awb] : [awb, awb]
  const priority = paceOnly || accountTrackmateOnly
    ? 'CASE WHEN s.vendor_awb_number = ? THEN 0 WHEN s.tracking_number = ? THEN 1 ELSE 2 END'
    : 'CASE WHEN s.tracking_number = ? THEN 0 WHEN s.order_id = ? THEN 1 ELSE 2 END'
  const paceMatch = paceOnly ? `AND (LOWER(s.vendor_code) = 'pace' OR EXISTS (
    SELECT 1 FROM vendor_api_configs vac WHERE vac.id = s.vendor_config_id AND LOWER(vac.vendor_code) = 'pace'
  ))` : ''
  const accountTrackmateMatch = accountTrackmateOnly ? `AND LOWER(COALESCE(
    (SELECT vac.vendor_code FROM vendor_api_configs vac WHERE vac.id = s.vendor_config_id), s.vendor_code
  )) = ?` : ''
  const [row] = await query(
    `SELECT UNIX_TIMESTAMP(s.created_at) AS booked_at,
            COALESCE(UNIX_TIMESTAMP(s.pushed_at),
              (SELECT MAX(UNIX_TIMESTAMP(t.event_time))
               FROM tracking_events t WHERE t.shipment_id = s.id AND t.status = ?)) AS dispatched_at
            ${paceOnly ? `, COALESCE(NULLIF(s.sender_city, ''),
              (SELECT NULLIF(sender.city, '') FROM senders sender WHERE sender.id = s.sender_id)) AS origin_city` : ''}
     FROM shipments s
     WHERE ${byId ? 's.id = ?' : `(${awbMatch}) AND COALESCE(s.is_trashed, 0) = 0`}
     ${paceMatch}
     ${accountTrackmateMatch}
     ${byId ? '' : `ORDER BY ${priority}, s.id DESC`}
     LIMIT 1`,
    [DISPATCHED_STATUS, ...(byId ? [shipmentId] : awbParams),
      ...(accountTrackmateOnly ? [vendorCode] : []), ...(byId ? [] : [awb, awb])]
  )
  if (!row) return null
  return {
    booked: formatOriginTime(row.booked_at),
    dispatched: formatOriginTime(row.dispatched_at),
    ...(paceOnly && { city: row.origin_city })
  }
}

function addPaceOriginEvents(events, origin) {
  const carrierEvents = events.filter(event => {
    const status = String(event.status || event.activity || '').trim()
    return status !== BOOKED_STATUS && status !== DISPATCHED_STATUS &&
      !(origin.booked && /^shipment booked$/i.test(status))
  })
  const location = origin.city?.trim().toUpperCase()
  const atOrigin = name => location ? `${location}, INDIA (${name})` : name
  return [
    ...carrierEvents,
    { status: DISPATCHED_STATUS, location: atOrigin('PRINCE EXPRESS HUB') },
    { status: BOOKED_STATUS, location: atOrigin('PRINCE EXPRESS') }
  ]
}

export async function recordedTrackingTimes(req, res, next) {
  const awb = typeof req.query.awb === 'string' ? req.query.awb.trim() : ''
  const originOnly = req.query.origin_only === '1'
  if (!awb) {
    if (originOnly) return res.status(400).json({ success: false, message: 'AWB number is required' })
    return next()
  }

  const paceOnly = !originOnly && isPaceVendor(null, req.query.vendor_code)
  const vendorCode = originOnly ? '' : String(req.query.vendor_code || '').trim().toLowerCase()
  const origin = await readOriginTracking({ awb, includeVendorAwb: !originOnly, paceOnly, vendorCode }).catch(error => {
    console.error('Tracking timestamp lookup failed:', error.message)
    return null
  })
  if (originOnly) {
    if (!origin) return res.status(404).json({ success: false, message: 'Shipment not found' })
    return res.json({ success: true, origin })
  }
  if (!origin) return next()

  const json = res.json.bind(res)
  res.json = body => {
    const tracking = body?.tracking
    if (body?.success && Array.isArray(tracking?.events)) {
      const sourceEvents = paceOnly && tracking.vendorCode === 'pace'
        ? addPaceOriginEvents(tracking.events, origin)
        : tracking.events
      const events = sourceEvents.flatMap(event => {
        const status = event.status || event.activity
        if (status !== BOOKED_STATUS && status !== DISPATCHED_STATUS) return [event]
        const timestamp = status === BOOKED_STATUS ? origin.booked : origin.dispatched
        return timestamp
          ? [{ ...event, ...timestamp, rawDate: timestamp.date, rawTime: timestamp.time }]
          : []
      })
      events.sort(newestTrackingEventFirst)
      return json({ ...body, tracking: { ...tracking, events } })
    }
    return json(body)
  }
  return next()
}

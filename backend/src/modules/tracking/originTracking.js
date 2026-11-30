import { query } from '../../config/db.js'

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

export async function readOriginTracking({ shipmentId, awb, includeVendorAwb = false }) {
  const byId = shipmentId != null
  const awbMatch = includeVendorAwb ? 's.tracking_number = ? OR s.order_id = ? OR s.vendor_awb_number = ?'
    : 's.tracking_number = ? OR s.order_id = ?'
  const awbParams = includeVendorAwb ? [awb, awb, awb] : [awb, awb]
  const priority = byId ? '' : 'ORDER BY CASE WHEN s.tracking_number = ? THEN 0 WHEN s.order_id = ? THEN 1 ELSE 2 END, s.id DESC'
  const [row] = await query(
    `SELECT UNIX_TIMESTAMP(s.created_at) AS booked_at,
            COALESCE(UNIX_TIMESTAMP(s.pushed_at),
              (SELECT MAX(UNIX_TIMESTAMP(t.event_time))
               FROM tracking_events t WHERE t.shipment_id = s.id AND t.status = ?)) AS dispatched_at
     FROM shipments s
     WHERE ${byId ? 's.id = ?' : `(${awbMatch}) AND COALESCE(s.is_trashed, 0) = 0`}
     ${priority}
     LIMIT 1`,
    [DISPATCHED_STATUS, ...(byId ? [shipmentId] : [...awbParams, awb, awb])]
  )
  if (!row) return null
  return {
    booked: formatOriginTime(row.booked_at),
    dispatched: formatOriginTime(row.dispatched_at)
  }
}

const dateForSort = value => String(value || '').replace(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/, '$3-$2-$1')
const trackingSortTime = event => Date.parse(`${dateForSort(event.date || event.rawDate)} ${event.time || event.rawTime || '00:00'}`) || 0

export async function recordedTrackingTimes(req, res, next) {
  const awb = typeof req.query.awb === 'string' ? req.query.awb.trim() : ''
  const originOnly = req.query.origin_only === '1'
  if (!awb) {
    if (originOnly) return res.status(400).json({ success: false, message: 'AWB number is required' })
    return next()
  }

  const origin = await readOriginTracking({ awb, includeVendorAwb: !originOnly }).catch(error => {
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
      const events = tracking.events.flatMap(event => {
        const status = event.status || event.activity
        if (status !== BOOKED_STATUS && status !== DISPATCHED_STATUS) return [event]
        const timestamp = status === BOOKED_STATUS ? origin.booked : origin.dispatched
        return timestamp
          ? [{ ...event, ...timestamp, rawDate: timestamp.date, rawTime: timestamp.time }]
          : []
      })
      events.sort((a, b) => trackingSortTime(b) - trackingSortTime(a))
      return json({ ...body, tracking: { ...tracking, events } })
    }
    return json(body)
  }
  return next()
}

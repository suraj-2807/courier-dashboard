const atlanticHubArrival = /^\s*arrived\s*(?:@|at\b)\s*atlantic\s*courier\s+hub\b/i

function trackingDisplayText(value) {
  return typeof value === 'string'
    ? value.replace(atlanticHubArrival, 'Arrived at Prince Exp Hub')
    : value
}

function trackingDisplayEvent(event) {
  const displayEvent = { ...event }
  for (const field of ['status', 'activity', 'description', 'event_description']) {
    if (typeof event[field] === 'string') displayEvent[field] = trackingDisplayText(event[field])
  }
  return displayEvent
}

function liveTrackingDisplay(tracking) {
  return {
    ...tracking,
    currentStatus: trackingDisplayText(tracking.currentStatus),
    events: tracking.events.map(trackingDisplayEvent),
    ...(tracking.apiLog && {
      apiLog: { ...tracking.apiLog, status: trackingDisplayText(tracking.apiLog.status) }
    })
  }
}

export function presentTracking(req, res, next) {
  const json = res.json.bind(res)
  res.json = body => {
    if (!body?.success) return json(body)

    if (Array.isArray(body.tracking?.events)) {
      return json({ ...body, tracking: liveTrackingDisplay(body.tracking) })
    }

    const recordKey = body.booking ? 'booking' : 'shipment'
    const record = body[recordKey]
    if (Array.isArray(record?.tracking_events)) {
      return json({ ...body, [recordKey]: { ...record, tracking_events: record.tracking_events.map(trackingDisplayEvent) } })
    }

    return json(body)
  }
  return next()
}

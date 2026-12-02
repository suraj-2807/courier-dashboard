const IST_OFFSET = '+05:30'

function parseTrackingDate(date, time) {
  const value = String(date ?? '').trim().replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1')
  if (!value) return NaN

  // A carrier can supply its time inside the date field.
  const hasTime = /\d{1,2}:\d{2}/.test(value)
  const datePart = value.replace(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?=\s|$)/, (_, day, month, year) =>
    `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  )
  const dateTime = hasTime ? datePart : `${datePart} ${String(time || '00:00').trim()}`

  // Match the dashboard's IST origin times when the carrier omits a zone.
  if (/(?:Z|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC))$/i.test(dateTime)) return Date.parse(dateTime)
  return Date.parse(`${dateTime.replace(/(\d)T(?=\d)/, '$1 ')} GMT${IST_OFFSET}`)
}

export function trackingEventTimestamp(event) {
  const recorded = Date.parse(event.eventTime ?? '')
  if (Number.isFinite(recorded)) return recorded

  const raw = parseTrackingDate(event.rawDate, event.rawTime || event.time)
  if (Number.isFinite(raw)) return raw

  const displayed = parseTrackingDate(event.date, event.time || event.rawTime)
  return Number.isFinite(displayed) ? displayed : -Infinity
}

export function newestTrackingEventFirst(a, b) {
  const first = trackingEventTimestamp(a)
  const second = trackingEventTimestamp(b)
  return first === second ? 0 : first > second ? -1 : 1
}

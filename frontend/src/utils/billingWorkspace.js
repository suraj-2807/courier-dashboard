export const billingWorkspaceUrl = 'https://modern-mediumaquamarine-pheasant-48.hostingersite.com/'

export function billingShipmentUrl(booking) {
  const awb = String(booking.tracking_number ?? '').trim().toUpperCase()
  const status = String(booking.status ?? '').toLowerCase()

  if (!/^[A-Z0-9][A-Z0-9-]{2,59}$/.test(awb) || ['draft', 'cancelled', 'canceled', 'trashed'].includes(status)) {
    return null
  }

  return new URL(`/shipments?lookup=${encodeURIComponent(awb)}`, billingWorkspaceUrl).href
}

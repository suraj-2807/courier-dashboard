import { readFileSync } from 'node:fs'
import { verify } from 'node:crypto'
import express from 'express'
import { query } from '../../config/db.js'

const router = express.Router()
const verificationKey = readFileSync(new URL('./billing-lookup-public.pem', import.meta.url))
const freshnessSeconds = 60

router.get('/booking', async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  const { awb } = req.query
  const timestamp = req.get('X-Billing-Timestamp') || ''
  const signature = req.get('X-Billing-Signature') || ''

  if (typeof awb !== 'string' || !/^[A-Z0-9][A-Z0-9-]{2,59}$/.test(awb) ||
      !/^\d{10}$/.test(timestamp) || !/^[A-Za-z0-9+/]{342}==$/.test(signature) ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > freshnessSeconds ||
      !verify('sha256', Buffer.from(`prince-billing-booking-v1\n${timestamp}\n${awb}`), verificationKey, Buffer.from(signature, 'base64'))) {
    return res.status(401).json({ success: false })
  }

  try {
    const rows = await query(
      `SELECT s.id AS booking_id, s.tracking_number AS booking_awb,
              s.vendor_awb_number AS vendor_awb, s.forwarding_no AS forwarding_awb,
              s.vendor_awb_number_2 AS vendor_awb_2,
              COALESCE(NULLIF(vac.name, ''), NULLIF(cp.name, ''), s.vendor_code) AS carrier,
              COALESCE(NULLIF(s.vendor_code, ''), vac.vendor_code) AS vendor_code,
              s.service_code AS service, COALESCE(NULLIF(s.receiver_country, ''), rcv.country) AS destination,
              DATE_FORMAT(s.created_at, '%Y-%m-%d') AS shipped_on,
              s.weight AS actual_kg,
              COALESCE(NULLIF(s.final_chargeable_weight, 0), NULLIF(s.chargeable_weight, 0), s.weight) AS booked_kg
       FROM shipments s
       LEFT JOIN vendor_api_configs vac ON vac.id = s.vendor_config_id
       LEFT JOIN courier_providers cp ON cp.id = s.courier_provider_id
       LEFT JOIN receivers rcv ON rcv.id = s.receiver_id
       WHERE s.tracking_number = ?
         AND (s.is_trashed = 0 OR s.is_trashed IS NULL)
         AND s.status NOT IN ('draft', 'cancelled', 'canceled', 'trashed')
       LIMIT 2`,
      [awb]
    )

    if (rows.length !== 1) {
      return res.status(rows.length ? 409 : 404).json({ success: false })
    }

    return res.json({ success: true, booking: rows[0] })
  } catch (error) {
    console.error('Billing booking lookup failed:', error.code)
    return res.status(503).json({ success: false })
  }
})

export default router

import assert from 'node:assert/strict'
import test from 'node:test'
import { newestTrackingEventFirst } from './src/modules/tracking/trackingEventTime.js'

test('mixed carrier and origin events sort newest first, including Pacific ordinal dates', () => {
  const events = [
    { status: 'Manifested', date: '28/11/2026', time: '05:38 PM', eventTime: '2026-11-28T12:08:00Z' },
    { status: 'Booked', rawDate: '28/11/2026', rawTime: '05:02 PM' },
    { status: 'Arrived at hub', date: '30th November 2026', time: '8:30 PM' },
    { status: 'In transit', date: '2nd December 2026', time: '1:25 AM', rawDate: 'invalid' },
    { status: 'Departed', rawDate: '2026-12-02T01:05:00', rawTime: '01:05:00' },
    { status: 'Unknown date', date: '' },
    { status: 'Processed', rawDate: '2026-12-01T19:28:00Z' },
    { status: 'Arrived at gateway', date: '2nd December 2026', time: '12:58 AM' }
  ]

  assert.deepEqual(events.sort(newestTrackingEventFirst).map(event => event.status), [
    'In transit', 'Departed', 'Processed', 'Arrived at gateway', 'Arrived at hub',
    'Manifested', 'Booked', 'Unknown date'
  ])
})

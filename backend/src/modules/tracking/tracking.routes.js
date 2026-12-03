import express from 'express'
import { searchTracking, liveTrack } from './tracking.controller.js'
import { recordedTrackingTimes } from './originTracking.js'
import { presentTracking } from './trackingPresentation.js'

const router = express.Router()

// Public route — no auth required for tracking
router.get('/search', presentTracking, searchTracking)

// Live tracking via vendor APIs (Pacific, FlySwift, etc.)
router.get('/live', presentTracking, recordedTrackingTimes, liveTrack)

export default router

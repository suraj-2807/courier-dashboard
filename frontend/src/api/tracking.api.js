import api from './axios'

export const trackingApi = {
  search: (trackingNumber) =>
    api.get('/tracking/search', {
      params: { tracking_number: trackingNumber }
    }),

  liveTrack: (awb, vendorCode, details = false) =>
    api.get(details ? '/tracking/live-details' : '/tracking/live', {
      params: {
        awb,
        ...(vendorCode ? { vendor_code: vendorCode } : {})
      }
    })
}

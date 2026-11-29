import { createServer } from 'node:http'

console.log('--- STARTING COURIER ADMIN SERVER ---')
const getPort = () => process.env.PORT || 5000

if (process.env.COURIER_MIGRATION_HOLD === 'true') {
  // Keep this deployment closed while the database and uploads are being copied.
  createServer((_request, response) => {
    response.writeHead(503, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    })
    response.end('Prince Express migration is in progress.\n')
  }).listen(getPort())
} else {
  const [{ default: app }, { initializeDb }, { startBackgroundTrackingSyncCron }] = await Promise.all([
    import('./app.js'),
    import('./config/db.js'),
    import('./services/trackingSync.service.js')
  ])

  const PORT = getPort()
  console.log(`Attempting to bind to port: ${PORT}`)

  // Initialize database then start server
  initializeDb().then(() => {
    const server = app.listen(PORT, () => {
      console.log(`Server successfully running on port ${PORT}`)
      // Start background tracking & forwarding number sync cron
      if (process.env.COURIER_TRACKING_SYNC_ENABLED !== 'false') {
        startBackgroundTrackingSyncCron()
      }
    })

    server.on('error', (error) => {
      console.error('SERVER BINDING ERROR:', error)
    })
  }).catch((error) => {
    console.error('CRITICAL SERVER BOOTSTRAPPING ERROR:', error)
  })
}

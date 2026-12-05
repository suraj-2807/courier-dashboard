import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url))
const frontendLock = new URL('../../frontend/package-lock.json', import.meta.url)

if (!existsSync(frontendLock)) {
  // Hostinger's backend deployment contains only the selected repository directory.
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) {
    throw new Error('A backend-only deployment requires a built frontend in backend/dist.')
  }
  console.log('Using the bundled frontend.')
} else {
  for (const args of [['ci', '--include=dev'], ['run', 'build']]) {
    const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: frontend,
      stdio: 'inherit'
    })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
}

import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { freePort, killGroup, startNode } from './fixtures/rhizome-node.js'
import { startSelfHealth } from './fixtures/self-health.js'
import { RUN_MARKER, appendCapped, guardCleanup, isRunHome, signalOwnedGroup } from './fixtures/process-utils.js'
import { NODE_FILE } from './node-file.js'
import globalTeardown from './global-teardown.js'

// Playwright transpiles e2e files to CommonJS, which provides `__dirname`.
const ROOT = resolve(__dirname, '..')
const VITE_TIMEOUT_MS = 180_000

async function waitForApp (url, child, log) {
  const deadline = Date.now() + VITE_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`quasar dev exited ${child.exitCode}:\n${log()}`)
    try {
      const response = await fetch(url)
      if (response.status === 200) return
    } catch {}
    await new Promise((done) => setTimeout(done, 500))
  }
  throw new Error(`quasar dev did not answer at ${url}:\n${log()}`)
}

/**
 * Starts the Rhizome node and, where there is a checkout of it, Self-Health
 * beside it, then `quasar dev -m pwa` proxying to them, unless
 * `JOT_E2E_NO_APP=1` (set by `yarn e2e:chromium`), which leaves out the dev
 * server and `appUrl`. What is running is recorded in `e2e/.node.json` as
 * soon as it exists (`url`, `home`, `pids.rhizome`, then `pids.vite`, then
 * the app URL and accounts), so
 * `global-teardown.js` can stop whatever was started. Until setup finishes, a
 * SIGINT, SIGTERM or process exit kills both process groups and removes the
 * node's temporary HOME. A record left by a run that ended without teardown
 * (such as a runner killed outright) is torn down first; teardown signals
 * only processes proven to be that run's. Both processes carry
 * `JOT_E2E_RUN=<home>` for that proof.
 */
export default async function globalSetup () {
  await globalTeardown()
  const node = await startNode()
  process.env.RHIZOME_URL = node.url
  const record = { url: node.url, home: node.home, pids: { rhizome: node.pid } }
  const save = () => writeFileSync(NODE_FILE, JSON.stringify(record, null, 2))
  save()

  let vite = null
  let health = null
  const release = guardCleanup(() => {
    if (vite) signalOwnedGroup(vite.pid, node.home, 'quasar', 'SIGKILL')
    if (health) signalOwnedGroup(health.pid, node.home, 'self-health.py', 'SIGKILL')
    signalOwnedGroup(node.pid, node.home, 'cognicist_server', 'SIGKILL')
    if (isRunHome(node.home)) rmSync(node.home, { recursive: true, force: true })
    rmSync(NODE_FILE, { force: true })
  })

  try {
    if (process.env.JOT_E2E_NO_APP === '1') {
      Object.assign(record, { admin: node.admin, member: node.member })
      save()
      release()
      return
    }
    // Where there is a checkout of it; `healthUrl` tells the specs.
    health = await startSelfHealth(node)
    if (health) {
      record.healthUrl = health.url
      record.pids.health = health.pid
      save()
    }
    const port = await freePort()
    const appUrl = `http://127.0.0.1:${port}`
    let log = ''
    // Piped stdout is not a TTY, so Quasar does not open a browser.
    vite = spawn('npx', ['quasar', 'dev', '-m', 'pwa', '--port', String(port), '--hostname', '127.0.0.1'], {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, RHIZOME_URL: node.url, ...(health && { SELF_HEALTH_URL: health.url }), [RUN_MARKER]: node.home }
    })
    record.pids.vite = vite.pid
    save()
    vite.stdout.on('data', (chunk) => (log = appendCapped(log, chunk)))
    vite.stderr.on('data', (chunk) => (log = appendCapped(log, chunk)))
    await waitForApp(appUrl, vite, () => log)

    Object.assign(record, { appUrl, admin: node.admin, member: node.member })
    save()
    release()
  } catch (err) {
    try {
      await killGroup(vite)
      await health?.stop()
      await node.stop()
      rmSync(NODE_FILE, { force: true })
    } finally {
      release()
    }
    throw err
  }
}

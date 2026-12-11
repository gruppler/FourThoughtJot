import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { freePort, killGroup, startNode } from './fixtures/rhizome-node.js'
import { NODE_FILE } from './node-file.js'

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
 * Starts the Rhizome node, then `quasar dev -m pwa` proxying to it, and writes
 * both (URLs, credentials, process ids, the node's temporary HOME) to
 * `e2e/.node.json` for the specs and for `global-teardown.js`.
 */
export default async function globalSetup () {
  const node = await startNode()
  process.env.RHIZOME_URL = node.url
  let vite = null
  try {
    const port = await freePort()
    const appUrl = `http://127.0.0.1:${port}`
    let log = ''
    // Piped stdout is not a TTY, so Quasar does not open a browser.
    vite = spawn('npx', ['quasar', 'dev', '-m', 'pwa', '--port', String(port), '--hostname', '127.0.0.1'], {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, RHIZOME_URL: node.url }
    })
    vite.stdout.on('data', (chunk) => (log += chunk))
    vite.stderr.on('data', (chunk) => (log += chunk))
    await waitForApp(appUrl, vite, () => log)

    await writeFile(NODE_FILE, JSON.stringify({
      url: node.url,
      appUrl,
      admin: node.admin,
      member: node.member,
      home: node.home,
      pids: { rhizome: node.pid, vite: vite.pid }
    }, null, 2))
  } catch (err) {
    await killGroup(vite)
    await node.stop()
    throw err
  }
}

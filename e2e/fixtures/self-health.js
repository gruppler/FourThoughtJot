import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ADMIN, MEMBER, freePort, killGroup } from './rhizome-node.js'
import { RUN_MARKER, appendCapped, cleanEnv, isRunHome } from './process-utils.js'

const TIMEOUT_MS = 60_000

/**
 * Starts a throwaway Self-Health beside the e2e node `node`, sharing its HOME,
 * accounts, and ledger, and seeded by `self-health.py`. Resolves `{ url, pid,
 * stop }`, or null where there is no Self-Health checkout (`SELF_HEALTH_DIR`,
 * by default `../self-health`). It runs on Rhizome's own Python, and is given
 * no model key that works, so no agent can answer.
 */
export async function startSelfHealth (node, { dir = process.env.SELF_HEALTH_DIR || '../self-health', rhizomeDir = process.env.RHIZOME_DIR || '../rhizome' } = {}) {
  const checkout = resolve(dir)
  if (!existsSync(join(checkout, 'self_health', 'app.py'))) return null
  if (!isRunHome(node.home)) throw new Error(`Refusing to start Self-Health under ${node.home}`)
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const { OPENAI_API_KEY: _openai, ...env } = cleanEnv(process.env, node.home, {
    ANTHROPIC_API_KEY: 'e2e-no-such-key',
    PYTHONPATH: checkout,
    PYTHONDONTWRITEBYTECODE: '1',
    RHIZOME_ACCOUNTS_ENABLED: 'true',
    RHIZOME_EMBEDDING_MODEL: '',
    RHIZOME_NETWORK_PEER_ENABLED: 'false',
    [RUN_MARKER]: node.home
  })
  for (const key of Object.keys(env)) if (key.startsWith('SELF_HEALTH_')) delete env[key]
  let log = ''
  const server = spawn(join(resolve(rhizomeDir), '.venv', 'bin', 'python'),
    [join(__dirname, 'self-health.py'), String(port), ADMIN.login, ADMIN.password, MEMBER.login, MEMBER.password],
    { cwd: node.home, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env })
  server.stdout.on('data', (chunk) => (log = appendCapped(log, chunk)))
  server.stderr.on('data', (chunk) => (log = appendCapped(log, chunk)))
  const deadline = Date.now() + TIMEOUT_MS
  for (;;) {
    if (server.exitCode !== null) throw new Error(`Self-Health exited ${server.exitCode}:\n${log}`)
    if (Date.now() > deadline) {
      await killGroup(server)
      throw new Error(`Self-Health did not answer at ${url}:\n${log}`)
    }
    try {
      if ((await fetch(`${url}/api/account`)).ok) break
    } catch {}
    await new Promise((done) => setTimeout(done, 200))
  }
  return { url, pid: server.pid, stop: () => killGroup(server) }
}

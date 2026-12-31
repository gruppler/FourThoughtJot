import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RUN_MARKER, appendCapped, cleanEnv, escalateGroup, guardCleanup, isRunHome, signalOwnedGroup } from './process-utils.js'

// Playwright transpiles e2e files to CommonJS, which provides `__dirname`.
// Plain Node ES module scripts have no `__dirname` and pass `seed` instead.
const defaultSeed = () => join(__dirname, 'seed.py')
const HEALTH_TIMEOUT_MS = 60_000

export const ADMIN = Object.freeze({ login: 'e2e-admin', password: 'admin-password-e2e' })
export const MEMBER = Object.freeze({ login: 'e2e-member', password: 'member-password-e2e' })

/** A TCP port that was free on 127.0.0.1 a moment ago. */
export function freePort () {
  return new Promise((done, fail) => {
    const server = createServer()
    server.unref()
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => done(port))
    })
  })
}

function run (command, args, options) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk) => (output = appendCapped(output, chunk)))
    child.stderr.on('data', (chunk) => (output = appendCapped(output, chunk)))
    child.on('error', fail)
    child.on('exit', (code) => (code === 0 ? done(output) : fail(new Error(`${command} exited ${code}:\n${output}`))))
  })
}

/** Resolves once `url` answers 200, or rejects when `child` exits or time runs out. */
async function waitForHealth (url, child, log) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Rhizome exited ${child.exitCode}:\n${log()}`)
    try {
      const response = await fetch(url)
      if (response.status === 200) return
    } catch {}
    await new Promise((done) => setTimeout(done, 200))
  }
  throw new Error(`Rhizome did not become healthy at ${url}:\n${log()}`)
}

/**
 * Sends SIGTERM to a detached child's whole process group, then SIGKILL after
 * `timeoutMs` while any member lives. Does nothing for a child that has
 * already exited.
 */
export async function killGroup (child, timeoutMs = 10_000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    return
  }
  // The group was this child's when signalled; a group id is not reused
  // while any member of the group is alive.
  await escalateGroup(child.pid, { timeoutMs })
}

/**
 * Starts a throwaway Rhizome node from the checkout at `rhizomeDir`, under a
 * temporary `HOME`, with accounts on, peering and auto-update off, and an
 * admin and a staking member account, created by the `seed` script.
 * `stop()` kills the server and deletes the temporary `HOME`.
 */
export async function startNode ({ rhizomeDir = process.env.RHIZOME_DIR || '../rhizome', seed = defaultSeed() } = {}) {
  const dir = resolve(rhizomeDir)
  const python = join(dir, '.venv', 'bin', 'python')
  const home = await mkdtemp(join(tmpdir(), 'jot-e2e-rhizome-'))
  let server = null
  const stop = async () => {
    await killGroup(server)
    await rm(home, { recursive: true, force: true })
  }
  // Until the node is healthy and handed to the caller, an interrupt or exit
  // still kills the detached server and removes HOME.
  const release = guardCleanup(() => {
    if (server) signalOwnedGroup(server.pid, home, 'cognicist_server', 'SIGKILL')
    if (isRunHome(home)) rmSync(home, { recursive: true, force: true })
  })

  try {
    await run(python, [seed, ADMIN.login, ADMIN.password, MEMBER.login, MEMBER.password], {
      cwd: dir,
      env: cleanEnv(process.env, home)
    })

    const port = await freePort()
    const url = `http://127.0.0.1:${port}`
    let log = ''
    server = spawn(python, ['-m', 'rhizome.cognicist_server'], {
      cwd: dir,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: cleanEnv(process.env, home, {
        RHIZOME_ACCOUNTS_ENABLED: 'true',
        // The specs search for exact words. Search by meaning, where the node has
        // it, would add near matches from whatever model this computer runs.
        RHIZOME_EMBEDDING_MODEL: '',
        // No spec may ask a model provider anything, such as whether a made-up key works.
        RHIZOME_MODEL_DISCOVERY: '0',
        RHIZOME_NETWORK_PEER_ENABLED: 'false',
        RHIZOME_AUTOUPDATE: 'off',
        RHIZOME_HOST: '127.0.0.1',
        RHIZOME_PORT: String(port),
        // Runs the server directly, without the self-updating launcher.
        RHIZOME_LAUNCHER_PROTOCOL: '2',
        [RUN_MARKER]: home
      })
    })
    server.stdout.on('data', (chunk) => (log = appendCapped(log, chunk)))
    server.stderr.on('data', (chunk) => (log = appendCapped(log, chunk)))
    await waitForHealth(`${url}/api/health`, server, () => log)

    return { url, home, pid: server.pid, admin: { ...ADMIN }, member: { ...MEMBER }, stop }
  } catch (err) {
    await stop()
    throw err
  } finally {
    release()
  }
}

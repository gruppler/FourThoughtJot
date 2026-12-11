// Firefox smoke test for the built extension: `yarn e2e:firefox`.
//
// Starts a throwaway Rhizome node and a local collector, loads a test copy of
// `dist/bex-firefox` (with host access to the node and a harness page) into
// Firefox through `web-ext run` with a temporary profile, and waits for the
// harness to post the results of login, stake, vote and logout made through
// the real background relay. Every process it starts runs in one process
// group per child and is killed on exit, failure, SIGINT or SIGTERM; on a
// signal only groups proven to be this run's (`JOT_E2E_RUN`) are signalled.
// web-ext's temporary profile lives under a TMPDIR this script owns and
// deletes. `JOT_E2E_VERBOSE=1` passes `--verbose` to web-ext.
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startNode, killGroup } from '../fixtures/rhizome-node.js'
import { RUN_MARKER, appendCapped, guardCleanup, signalOwnedGroup } from '../fixtures/process-utils.js'
import { serve, testCopy } from './fixtures.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const BUILD = join(ROOT, 'dist/bex-firefox')
const GECKO_ID = 'jot@fourthought.invalid'
const UUID = '6a1f0c2e-4b7d-4e93-8c15-2f9d7b3a5e01'
const RESULT_TIMEOUT_MS = 90_000
const FIREFOX = process.env.FIREFOX_BIN || '/usr/bin/firefox'

/** Pids of processes whose command line mentions `needle`. */
function processesMentioning (needle) {
  const found = []
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue
    try {
      if (readFileSync(`/proc/${entry}/cmdline`, 'utf8').includes(needle)) found.push(Number(entry))
    } catch {}
  }
  return found
}

async function main () {
  let node = null
  let collector = null
  let copy = null
  let firefoxTmp = null
  let webExt = null
  let log = ''

  const release = guardCleanup(() => {
    if (webExt) signalOwnedGroup(webExt.pid, firefoxTmp, 'web-ext', 'SIGKILL')
    if (node) signalOwnedGroup(node.pid, node.home, 'cognicist_server', 'SIGKILL')
    for (const dir of [copy, firefoxTmp, node?.home]) if (dir) rmSync(dir, { recursive: true, force: true })
  })

  try {
    node = await startNode({ rhizomeDir: process.env.RHIZOME_DIR || join(ROOT, '../rhizome'), seed: join(HERE, '../fixtures/seed.py') })

    let deliver
    const delivered = new Promise((done) => (deliver = done))
    collector = await serve((req, body) => {
      if (req.method === 'POST') deliver(body)
      return { body: 'ok' }
    })

    copy = await testCopy(BUILD, node.url, { extraOrigins: [collector.url] })
    await copyFile(join(HERE, 'harness.html'), join(copy, 'harness.html'))
    await copyFile(join(HERE, 'harness.js'), join(copy, 'harness.js'))
    await writeFile(join(copy, 'harness-config.json'), JSON.stringify({
      nodeUrl: node.url,
      collector: `${collector.url}/results`,
      login: node.member.login,
      password: node.member.password,
      thought: `E2E Firefox smoke thought ${Date.now()}`
    }))

    firefoxTmp = await mkdtemp(join(tmpdir(), 'jot-e2e-firefox-'))
    webExt = spawn(join(ROOT, 'node_modules/.bin/web-ext'), [
      'run',
      '--source-dir', copy,
      `--firefox=${FIREFOX}`,
      '--no-reload',
      '--no-input',
      ...(process.env.JOT_E2E_VERBOSE ? ['--verbose'] : []),
      '--pref', 'extensions.originControls.grantByDefault=true',
      // web-ext writes string prefs into user.js between double quotes without
      // escaping, so the JSON's own quotes are escaped here.
      '--pref', `extensions.webextensions.uuids=${JSON.stringify({ [GECKO_ID]: UUID }).replaceAll('"', '\\"')}`,
      '--start-url', `moz-extension://${UUID}/harness.html`
    ], {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TMPDIR: firefoxTmp, [RUN_MARKER]: firefoxTmp }
    })
    webExt.stdout.on('data', (chunk) => (log = appendCapped(log, chunk)))
    webExt.stderr.on('data', (chunk) => (log = appendCapped(log, chunk)))
    const exited = new Promise((done) => webExt.on('exit', (code) => done(code)))

    let timer
    const timedOut = new Promise((done) => (timer = setTimeout(() => done(null), RESULT_TIMEOUT_MS)))
    const body = await Promise.race([
      delivered,
      timedOut,
      exited.then((code) => { throw new Error(`web-ext exited ${code} before the harness reported:\n${log}`) })
    ])
    clearTimeout(timer)
    if (body === null) throw new Error(`no harness result within ${RESULT_TIMEOUT_MS / 1000}s:\n${log}`)

    const payload = JSON.parse(body)
    if (!payload.ok) throw new Error(`harness failed: ${payload.error}; so far: ${JSON.stringify(payload.results)}`)
    const { results } = payload
    if (results.set?.ok !== true) throw new Error(`node.set failed: ${JSON.stringify(results.set)}`)
    if (results.granted !== true) throw new Error(`host access not granted: ${JSON.stringify(results)}`)
    const [rule, ...extra] = results.rules ?? []
    const condition = rule?.condition ?? {}
    if (extra.length || rule?.id !== 1 || condition.urlFilter !== `|${node.url}/`) {
      throw new Error(`unexpected Origin rule: ${JSON.stringify(results.rules)}`)
    }
    for (const step of ['login', 'stake', 'vote', 'logout']) {
      if (results[step] !== 200) throw new Error(`${step} answered ${results[step]}: ${JSON.stringify(results)}`)
    }
    console.log(`firefox smoke: login ${results.login}, stake ${results.stake}, vote ${results.vote}, logout ${results.logout}`)
  } finally {
    await killGroup(webExt)
    await node?.stop()
    await collector?.close()
    for (const dir of [copy, firefoxTmp]) if (dir) await rm(dir, { recursive: true, force: true })
    release()
    const left = firefoxTmp ? processesMentioning(firefoxTmp) : []
    if (left.length) {
      console.error(`processes still running from this run: ${left.join(', ')}`)
      process.exitCode = 1
    }
  }
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (err) => {
    console.error(err?.stack ?? err)
    process.exit(1)
  }
)

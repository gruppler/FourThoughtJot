#!/usr/bin/env node
// Builds, packages and publishes the browser extension, and puts what the
// app's Settings page offers at /extension/ on the live site.
//
//   yarn extension [--bump patch|minor|major|X.Y.Z] [--dry-run] [--no-build]
//                  [--skip-chrome] [--skip-firefox]
//   yarn extension --check-chrome
//
// Every run builds both extensions (unless --no-build) and writes, to
// $JOT_EXTENSION_DIR (default $JOT_RELEASES/extension, ~/.local/share/jot/extension):
//
//   jot-chrome-X.Y.Z.zip     the Chrome package, to load unpacked or upload
//   jot-firefox-X.Y.Z.zip    the Firefox package, unsigned
//   jot-firefox-X.Y.Z.xpi    the signed Firefox add-on (unlisted signing only)
//   updates.json             Firefox's update manifest for that add-on
//   extension.json           what Settings reads: the version, files and store links
//
// It copies them into the live release too, and `yarn deploy:pwa` carries
// them into every later one. Then, where deploy/extension.env (see
// deploy/extension.env.example) has the credentials:
//
//   - Firefox: signs on addons.mozilla.org (AMO_CHANNEL unlisted: the signed
//     add-on is self-hosted here and updates itself from updates.json;
//     listed: it goes to Mozilla's review and is offered from its listing).
//   - Chrome: uploads to the Chrome Web Store and submits it for review.
//
// Without them it only packages. --dry-run prints each step instead, and
// --check-chrome only asks the Chrome Web Store for the item's status.

import { spawnSync } from 'node:child_process'
import { sign } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** `KEY=value` lines; blank lines and `#` comments are skipped, and one pair of quotes is dropped. */
export function parseEnv (text) {
  const env = {}
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!match || line.trim().startsWith('#')) continue
    env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return env
}

/** `version` raised by `kind` (patch, minor, major), or `kind` itself when it is a version. */
export function bumpVersion (version, kind) {
  if (/^\d+\.\d+\.\d+$/.test(kind)) return kind
  const [major, minor, patch] = version.split('.').map(Number)
  if (kind === 'major') return `${major + 1}.0.0`
  if (kind === 'minor') return `${major}.${minor + 1}.0`
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`
  throw new Error(`--bump takes patch, minor, major or a version such as 1.2.3, not ${kind}`)
}

/** Which publishing steps the environment's credentials allow. */
export function plan (env) {
  const channel = env.AMO_CHANNEL || 'unlisted'
  if (!['listed', 'unlisted'].includes(channel)) throw new Error('AMO_CHANNEL is listed or unlisted')
  const site = (env.JOT_PUBLIC_URL || '').replace(/\/+$/, '')
  return {
    firefox: Boolean(env.AMO_JWT_ISSUER && env.AMO_JWT_SECRET),
    channel,
    // A self-hosted add-on says where its updates are, which needs the site's address.
    updateUrl: channel === 'unlisted' && site ? `${site}/extension/updates.json` : null,
    chrome: Boolean(env.CWS_EXTENSION_ID && env.CWS_PUBLISHER_ID && env.CWS_SERVICE_ACCOUNT_KEY)
  }
}

/** The Firefox manifest as built, with the add-on's id and update address set. */
export function firefoxManifest (manifest, { addonId, updateUrl }) {
  const gecko = { ...manifest.browser_specific_settings?.gecko }
  if (addonId) gecko.id = addonId
  if (updateUrl) gecko.update_url = updateUrl
  return { ...manifest, browser_specific_settings: { ...manifest.browser_specific_settings, gecko } }
}

/** extension.json: what the app's Settings page offers. File names are relative to /extension/. */
export function releaseManifest ({ version, env, signedXpi, previous = {} }) {
  const chromeStore = env.CHROME_STORE_URL ||
    (env.CWS_EXTENSION_ID ? `https://chromewebstore.google.com/detail/${env.CWS_EXTENSION_ID}` : previous.chrome?.store_url ?? null)
  return {
    version,
    chrome: { store_url: chromeStore || null, zip: `jot-chrome-${version}.zip` },
    firefox: {
      store_url: env.FIREFOX_LISTING_URL || previous.firefox?.store_url || null,
      xpi: signedXpi ? `jot-firefox-${version}.xpi` : null,
      zip: `jot-firefox-${version}.zip`
    }
  }
}

/** Firefox's update manifest for a self-hosted add-on. */
export function updatesManifest ({ addonId, version, xpiUrl }) {
  return { addons: { [addonId]: { updates: [{ version, update_link: xpiUrl }] } } }
}

/** Names in `dir` from releases other than `keep`'s files and the two manifests. */
export function stale (names, version) {
  return names.filter((name) => /^jot-(chrome|firefox)-\d+\.\d+\.\d+\.(zip|xpi)$/.test(name) && !name.includes(`-${version}.`))
}

function run (cmd, args, { dryRun, cwd = REPO, env } = {}) {
  console.log(`$ ${[cmd, ...args].map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`)
  if (dryRun) return
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: env ? { ...process.env, ...env } : process.env })
  if (result.status !== 0) throw new Error(`${cmd} failed with status ${result.status}`)
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n')

/** A zip of the tracked and new, not ignored, source files, for Mozilla's review of the bundled code. */
function sourceArchive (dir, { dryRun }) {
  const file = path.join(dir, 'source.zip')
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' })
  const files = listed.stdout.split('\n').filter((name) => name && existsSync(path.join(REPO, name)))
  console.log(`$ zip ${file} <${files.length} source files>`)
  if (!dryRun) {
    const result = spawnSync('zip', ['-q', '-@', file], { cwd: REPO, input: files.join('\n') })
    if (result.status !== 0) throw new Error('zip of the source failed')
  }
  return file
}

const STORE = 'https://chromewebstore.googleapis.com'
const base64url = (value) => Buffer.from(value).toString('base64url')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** An hour's access to the Chrome Web Store, as the service account whose JSON key is at `CWS_SERVICE_ACCOUNT_KEY`. */
async function chromeToken (env) {
  const file = env.CWS_SERVICE_ACCOUNT_KEY.replace(/^~(?=\/)/, os.homedir())
  if (!existsSync(file)) throw new Error(`chrome: no service account key at ${file}`)
  const key = readJson(file)
  if (!key.client_email || !key.private_key) throw new Error(`chrome: ${file} is not a service account's JSON key`)
  const now = Math.floor(Date.now() / 1000)
  const claim = [{ alg: 'RS256', typ: 'JWT' }, {
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/chromewebstore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }].map((part) => base64url(JSON.stringify(part))).join('.')
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${claim}.${sign('sha256', claim, key.private_key).toString('base64url')}`
    })
  }).then((r) => r.json())
  if (!token.access_token) throw new Error(`chrome: no access token (${token.error_description || token.error || 'unknown error'})`)
  return token.access_token
}

/** Calls to the store's item: `call(step, method, action, body)`, where `step` names it in an error. */
async function chromeItem (env) {
  const headers = { Authorization: `Bearer ${await chromeToken(env)}` }
  const item = `v2/publishers/${env.CWS_PUBLISHER_ID}/items/${env.CWS_EXTENSION_ID}`
  return async (step, method, action, body) => {
    const response = await fetch(`${STORE}/${action === 'upload' ? 'upload/' : ''}${item}:${action}`, { method, headers, body })
    const answer = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(`chrome: ${step} failed: ${answer.error?.message || `status ${response.status}`}`)
    return answer
  }
}

async function chromePublish (zip, env, { dryRun }) {
  console.log(`chrome: upload ${path.basename(zip)} to item ${env.CWS_EXTENSION_ID}, then submit it for review`)
  if (dryRun) return
  const call = await chromeItem(env)
  let { uploadState } = await call('upload', 'POST', 'upload', readFileSync(zip))
  // The store may still be reading the package.
  for (let tries = 0; uploadState === 'IN_PROGRESS' && tries < 60; tries++) {
    await sleep(3000)
    uploadState = (await call('upload', 'GET', 'fetchStatus')).lastAsyncUploadState
  }
  if (uploadState !== 'SUCCEEDED') throw new Error(`chrome: upload failed: ${uploadState}`)
  const { state } = await call('publish', 'POST', 'publish')
  if (!['PENDING_REVIEW', 'PUBLISHED', 'PUBLISHED_TO_TESTERS', 'STAGED'].includes(state)) throw new Error(`chrome: publish failed: ${state}`)
  console.log(`chrome: ${state}`)
}

/** Says what the store has of the item: that the credentials work, with nothing changed. */
async function chromeCheck (env) {
  const status = await (await chromeItem(env))('check', 'GET', 'fetchStatus')
  const said = (revision) => revision
    ? [revision.state, ...(revision.distributionChannels ?? []).map((c) => c.crxVersion)].filter(Boolean).join(' ')
    : 'none'
  console.log(`chrome: the credentials work. Published: ${said(status.publishedItemRevisionStatus)}. Submitted: ${said(status.submittedItemRevisionStatus)}.`)
}

export async function main (argv = process.argv.slice(2), processEnv = process.env) {
  const flag = (name) => argv.includes(name)
  const bump = argv[argv.indexOf('--bump') + 1]
  const dryRun = flag('--dry-run')
  const envFile = path.join(REPO, 'deploy/extension.env')
  const env = { ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}), ...processEnv }
  const steps = plan(env)
  if (flag('--check-chrome')) {
    if (!steps.chrome) throw new Error('chrome: set CWS_EXTENSION_ID, CWS_PUBLISHER_ID, and CWS_SERVICE_ACCOUNT_KEY')
    return chromeCheck(env)
  }
  const releases = env.JOT_RELEASES || path.join(os.homedir(), '.local/share/jot')
  const out = env.JOT_EXTENSION_DIR || path.join(releases, 'extension')

  const pkgFile = path.join(REPO, 'package.json')
  const pkg = readJson(pkgFile)
  const version = flag('--bump') ? bumpVersion(pkg.version, bump) : pkg.version
  if (version !== pkg.version) {
    console.log(`version: ${pkg.version} -> ${version}`)
    if (!dryRun) writeJson(pkgFile, { ...pkg, version })
  }

  if (!flag('--no-build')) {
    run('yarn', ['build:chrome'], { dryRun })
    run('yarn', ['build:firefox'], { dryRun })
  }
  const firefoxDir = path.join(REPO, 'dist/bex-firefox')
  const manifestFile = path.join(firefoxDir, 'manifest.json')
  const addonId = env.FIREFOX_ADDON_ID || (existsSync(manifestFile) ? readJson(manifestFile).browser_specific_settings?.gecko?.id : null)
  if (!dryRun && existsSync(manifestFile)) {
    writeJson(manifestFile, firefoxManifest(readJson(manifestFile), { addonId, updateUrl: steps.firefox ? steps.updateUrl : null }))
  }

  if (!dryRun) mkdirSync(out, { recursive: true })
  const chromeZip = path.join(out, `jot-chrome-${version}.zip`)
  const firefoxZip = path.join(out, `jot-firefox-${version}.zip`)
  for (const [dir, zip] of [['dist/bex-chrome', chromeZip], ['dist/bex-firefox', firefoxZip]]) {
    if (!dryRun) rmSync(zip, { force: true })
    run('zip', ['-qr', zip, '.', '-x', 'Packaged.*'], { dryRun, cwd: path.join(REPO, dir) })
  }

  let signedXpi = false
  if (steps.firefox && !flag('--skip-firefox')) {
    const work = dryRun ? path.join(os.tmpdir(), 'jot-sign') : mkdtempSync(path.join(os.tmpdir(), 'jot-sign-'))
    const source = sourceArchive(work, { dryRun })
    // The keys go in web-ext's environment, never on the command line, which is printed and visible to other processes.
    run('npx', ['web-ext', 'sign', '--source-dir', firefoxDir, '--artifacts-dir', work, '--channel', steps.channel,
      '--upload-source-code', source,
      // A listed add-on waits for Mozilla's review, which can take days: submitting it is enough.
      ...(steps.channel === 'listed' ? ['--approval-timeout', '0'] : [])],
    { dryRun, env: { WEB_EXT_API_KEY: env.AMO_JWT_ISSUER, WEB_EXT_API_SECRET: env.AMO_JWT_SECRET } })
    if (steps.channel === 'unlisted' && !dryRun) {
      const xpi = readdirSync(work).find((name) => name.endsWith('.xpi'))
      if (!xpi) throw new Error('firefox: signing produced no .xpi')
      copyFileSync(path.join(work, xpi), path.join(out, `jot-firefox-${version}.xpi`))
      signedXpi = true
      if (steps.updateUrl) {
        const site = steps.updateUrl.replace(/\/extension\/updates\.json$/, '')
        writeJson(path.join(out, 'updates.json'), updatesManifest({ addonId, version, xpiUrl: `${site}/extension/jot-firefox-${version}.xpi` }))
      }
    }
    if (!dryRun) rmSync(work, { recursive: true, force: true })
  } else {
    console.log('firefox: not signed (no AMO_JWT_ISSUER and AMO_JWT_SECRET, or --skip-firefox)')
  }

  // A store that refuses does not keep the packages from the site: it is reported once they are there.
  let refused = null
  if (steps.chrome && !flag('--skip-chrome')) await chromePublish(chromeZip, env, { dryRun }).catch((err) => { refused = err })
  else console.log('chrome: not uploaded (no Chrome Web Store credentials, or --skip-chrome)')

  const manifestPath = path.join(out, 'extension.json')
  const previous = existsSync(manifestPath) ? readJson(manifestPath) : {}
  const release = releaseManifest({ version, env, signedXpi: signedXpi || (dryRun && steps.firefox && steps.channel === 'unlisted'), previous })
  console.log(`extension.json: ${JSON.stringify(release)}`)
  if (dryRun) return release
  writeJson(manifestPath, release)
  for (const name of stale(readdirSync(out), version)) rmSync(path.join(out, name))

  // Live now, without waiting for the next deploy.
  const current = path.join(releases, 'current')
  if (existsSync(current)) {
    rmSync(path.join(current, 'extension'), { recursive: true, force: true })
    run('cp', ['-a', out, path.join(current, 'extension')])
  }
  console.log(`extension: ${version} published to ${out}`)
  if (refused) throw refused
  return release
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`extension: ${err.message}`)
    process.exit(1)
  })
}

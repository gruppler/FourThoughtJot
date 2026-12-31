// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, verify } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bumpVersion, firefoxManifest, main, parseEnv, plan, releaseManifest, stale, updatesManifest } from '../../deploy/extension.mjs'

// The script works on the repository it lives in. Its file system is the
// real one, except that paths in the repository land in a scratch copy, so a
// run never touches package.json, dist/ or deploy/extension.env here.
const repo = vi.hoisted(() => ({ real: process.cwd(), scratch: null }))

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal()
  const at = (file) => (repo.scratch && typeof file === 'string' && (file === repo.real || file.startsWith(repo.real + '/'))
    ? repo.scratch + file.slice(repo.real.length)
    : file)
  const wrapped = Object.fromEntries(['copyFileSync', 'existsSync', 'mkdirSync', 'mkdtempSync', 'readdirSync', 'readFileSync', 'rmSync', 'writeFileSync']
    .map((name) => [name, (file, ...rest) => fs[name](at(file), ...rest)]))
  wrapped.copyFileSync = (from, to, ...rest) => fs.copyFileSync(at(from), at(to), ...rest)
  return { ...fs, ...wrapped, default: { ...fs, ...wrapped } }
})

// No build, zip, git, npx or cp runs; each call is recorded and answered.
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }))

const EXTENSION = path.join(repo.real, 'deploy/extension.mjs')

describe('yarn extension', () => {
  it('reads KEY=value lines, skipping comments and dropping quotes', () => {
    expect(parseEnv('# note\nA=1\nexport B="two words"\n\nC=\'x\'\n  D = 4 ')).toEqual({ A: '1', B: 'two words', C: 'x', D: '4' })
  })

  it('bumps the version, or takes one given', () => {
    expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4')
    expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0')
    expect(bumpVersion('1.2.3', '4.0.1')).toBe('4.0.1')
    expect(() => bumpVersion('1.2.3', 'huge')).toThrow(/--bump/)
  })

  it('publishes only where the credentials are, self-hosting an unlisted add-on', () => {
    expect(plan({})).toEqual({ firefox: false, channel: 'unlisted', updateUrl: null, chrome: false })
    expect(plan({ AMO_JWT_ISSUER: 'i', AMO_JWT_SECRET: 's', JOT_PUBLIC_URL: 'https://jot.example/' })).toMatchObject({
      firefox: true, updateUrl: 'https://jot.example/extension/updates.json'
    })
    expect(plan({ AMO_CHANNEL: 'listed', JOT_PUBLIC_URL: 'https://jot.example' }).updateUrl).toBeNull()
    expect(plan({ CWS_EXTENSION_ID: 'a', CWS_PUBLISHER_ID: 'b', CWS_SERVICE_ACCOUNT_KEY: 'c' }).chrome).toBe(true)
    expect(() => plan({ AMO_CHANNEL: 'beta' })).toThrow(/AMO_CHANNEL/)
  })

  it("sets the add-on's id and update address in the built manifest", () => {
    const built = { name: 'Jot', browser_specific_settings: { gecko: { id: 'jot@fourthought.invalid' } } }
    expect(firefoxManifest(built, { updateUrl: 'https://jot.example/extension/updates.json' }).browser_specific_settings.gecko)
      .toEqual({ id: 'jot@fourthought.invalid', update_url: 'https://jot.example/extension/updates.json' })
    expect(firefoxManifest(built, { addonId: 'jot@example.org' }).browser_specific_settings.gecko).toEqual({ id: 'jot@example.org' })
  })

  it('describes the release for Settings, keeping store links already known', () => {
    expect(releaseManifest({ version: '1.0.0', env: {}, signedXpi: false })).toEqual({
      version: '1.0.0',
      chrome: { store_url: null, zip: 'jot-chrome-1.0.0.zip' },
      firefox: { store_url: null, xpi: null, zip: 'jot-firefox-1.0.0.zip' }
    })
    const previous = { chrome: { store_url: 'https://store/old' }, firefox: { store_url: 'https://amo/jot' } }
    const next = releaseManifest({ version: '1.0.1', env: { CWS_EXTENSION_ID: 'abc' }, signedXpi: true, previous })
    expect(next.chrome.store_url).toBe('https://chromewebstore.google.com/detail/abc')
    expect(next.firefox).toEqual({ store_url: 'https://amo/jot', xpi: 'jot-firefox-1.0.1.xpi', zip: 'jot-firefox-1.0.1.zip' })
  })

  it("writes Firefox's update manifest, and drops other releases' packages", () => {
    expect(updatesManifest({ addonId: 'jot@x', version: '1.0.1', xpiUrl: 'https://j/extension/jot-firefox-1.0.1.xpi' })).toEqual({
      addons: { 'jot@x': { updates: [{ version: '1.0.1', update_link: 'https://j/extension/jot-firefox-1.0.1.xpi' }] } }
    })
    expect(stale(['jot-chrome-1.0.0.zip', 'jot-chrome-1.0.1.zip', 'jot-firefox-1.0.0.xpi', 'extension.json', 'updates.json'], '1.0.1'))
      .toEqual(['jot-chrome-1.0.0.zip', 'jot-firefox-1.0.0.xpi'])
  })
})

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })

describe('yarn extension, run', () => {
  let scratch, releases, out, logs, fetches

  const repoFile = (name) => path.join(repo.real, name)
  const readJsonAt = (file) => JSON.parse(readFileSync(file, 'utf8'))
  const writeJsonAt = (file, value) => {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(value))
  }

  const FIREFOX = { AMO_JWT_ISSUER: 'issuer', AMO_JWT_SECRET: 'secret' }
  let CHROME

  /** Answers each command as a working toolchain would; `fail` names one that exits 1. */
  function toolchain ({ fail = null, xpi = true } = {}) {
    spawnSync.mockImplementation((cmd, args) => {
      if (cmd === fail) return { status: 1 }
      if (cmd === 'git') return { status: 0, stdout: 'package.json\n\nmissing.js\n' }
      if (cmd === 'zip' && args[0] === '-qr') writeFileSync(args[1], 'zipped')
      if (cmd === 'npx' && xpi) {
        const work = args[args.indexOf('--artifacts-dir') + 1]
        writeFileSync(path.join(work, 'jot_signed-1.0.1.xpi'), 'signed')
      }
      return { status: 0 }
    })
  }

  /** The Chrome Web Store, answering the token, upload and publish requests in turn; `status` is an HTTP one. */
  function chromeStore (...answers) {
    fetches = []
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      fetches.push({ url, method: init.method, headers: init.headers, body: init.body })
      const { status = 200, ...answer } = answers[fetches.length - 1]
      return { ok: status < 400, status, json: async () => answer }
    }))
  }

  const commands = () => spawnSync.mock.calls.map(([cmd, args]) => [cmd, ...args].join(' '))
  const printed = () => logs.mock.calls.map(([line]) => line).join('\n')

  beforeEach(() => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'jot-extension-test-'))
    scratch = path.join(base, 'repo')
    releases = path.join(base, 'releases')
    out = path.join(releases, 'extension')
    repo.scratch = scratch
    writeJsonAt(repoFile('package.json'), { name: 'jot', version: '1.0.0' })
    mkdirSync(path.join(base, 'tmp'))
    const key = path.join(base, 'key.json')
    writeJsonAt(key, { client_email: 'jot@project.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) })
    CHROME = { CWS_EXTENSION_ID: 'item1', CWS_PUBLISHER_ID: 'pub1', CWS_SERVICE_ACCOUNT_KEY: key }
    vi.spyOn(os, 'tmpdir').mockReturnValue(path.join(base, 'tmp'))
    logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    spawnSync.mockReset()
    toolchain()
    chromeStore()
  })

  afterEach(() => {
    rmSync(path.dirname(scratch), { recursive: true, force: true })
    repo.scratch = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('prints each step of a dry run and changes nothing', async () => {
    mkdirSync(path.join(scratch, 'deploy'))
    writeFileSync(repoFile('deploy/extension.env'), '# from the file\nAMO_JWT_ISSUER=issuer\nAMO_JWT_SECRET=secret\nCWS_EXTENSION_ID=from-file\n')
    const home = path.join(path.dirname(scratch), 'home dir')
    vi.spyOn(os, 'homedir').mockReturnValue(home)
    const release = await main(['--bump', 'minor', '--dry-run'], { ...CHROME, JOT_PUBLIC_URL: 'https://jot.example' })

    expect(release).toEqual({
      version: '1.1.0',
      chrome: { store_url: 'https://chromewebstore.google.com/detail/item1', zip: 'jot-chrome-1.1.0.zip' },
      firefox: { store_url: null, xpi: 'jot-firefox-1.1.0.xpi', zip: 'jot-firefox-1.1.0.zip' }
    })
    // Only the source listing runs, to count the files Mozilla would get.
    expect(commands()).toEqual(['git ls-files -co --exclude-standard'])
    expect(fetch).not.toHaveBeenCalled()
    expect(readJsonAt(repoFile('package.json')).version).toBe('1.0.0')
    expect(existsSync(home)).toBe(false)

    const zip = path.join(home, '.local/share/jot/extension/jot-chrome-1.1.0.zip')
    const text = printed()
    expect(text).toContain('version: 1.0.0 -> 1.1.0')
    expect(text).toContain('$ yarn build:chrome')
    expect(text).toContain('$ yarn build:firefox')
    expect(text).toContain(`$ zip -qr ${JSON.stringify(zip)} . -x Packaged.*`)
    expect(text).toContain('<1 source files>')
    expect(text).toContain('--channel unlisted')
    expect(text).not.toContain('secret')
    expect(text).toContain('chrome: upload jot-chrome-1.1.0.zip to item item1, then submit it for review')
  })

  it('builds, signs, uploads and publishes a release, live at once', async () => {
    writeJsonAt(repoFile('dist/bex-firefox/manifest.json'), {
      name: 'Jot', browser_specific_settings: { gecko: { id: 'jot@fourthought.invalid' } }
    })
    writeJsonAt(path.join(out, 'extension.json'), { firefox: { store_url: 'https://amo/jot' } })
    writeFileSync(path.join(out, 'jot-chrome-0.9.0.zip'), 'old')
    writeFileSync(path.join(out, 'jot-firefox-0.9.0.xpi'), 'old')
    mkdirSync(path.join(releases, 'current/extension'), { recursive: true })
    writeFileSync(path.join(releases, 'current/extension/stale.txt'), 'old')
    chromeStore({ access_token: 'token' }, { uploadState: 'SUCCEEDED' }, { state: 'PENDING_REVIEW' })

    const release = await main(['--bump', 'patch'], { ...FIREFOX, ...CHROME, JOT_RELEASES: releases, JOT_PUBLIC_URL: 'https://jot.example/' })

    expect(release).toEqual({
      version: '1.0.1',
      chrome: { store_url: 'https://chromewebstore.google.com/detail/item1', zip: 'jot-chrome-1.0.1.zip' },
      firefox: { store_url: 'https://amo/jot', xpi: 'jot-firefox-1.0.1.xpi', zip: 'jot-firefox-1.0.1.zip' }
    })
    expect(readJsonAt(repoFile('package.json'))).toEqual({ name: 'jot', version: '1.0.1' })
    expect(readJsonAt(repoFile('dist/bex-firefox/manifest.json')).browser_specific_settings.gecko).toEqual({
      id: 'jot@fourthought.invalid', update_url: 'https://jot.example/extension/updates.json'
    })
    expect(readJsonAt(path.join(out, 'updates.json'))).toEqual(updatesManifest({
      addonId: 'jot@fourthought.invalid', version: '1.0.1', xpiUrl: 'https://jot.example/extension/jot-firefox-1.0.1.xpi'
    }))
    expect(readFileSync(path.join(out, 'jot-firefox-1.0.1.xpi'), 'utf8')).toBe('signed')
    expect(readJsonAt(path.join(out, 'extension.json'))).toEqual(release)
    expect(readdirSync(out).sort()).toEqual([
      'extension.json', 'jot-chrome-1.0.1.zip', 'jot-firefox-1.0.1.xpi', 'jot-firefox-1.0.1.zip', 'updates.json'
    ])
    expect(readFileSync(path.join(out, 'jot-chrome-1.0.1.zip'), 'utf8')).toBe('zipped')
    // The signing directory is gone once the add-on is copied out.
    expect(readdirSync(os.tmpdir())).toEqual([])
    expect(existsSync(path.join(releases, 'current/extension'))).toBe(false)

    const calls = spawnSync.mock.calls
    expect(commands()).toEqual([
      'yarn build:chrome',
      'yarn build:firefox',
      `zip -qr ${path.join(out, 'jot-chrome-1.0.1.zip')} . -x Packaged.*`,
      `zip -qr ${path.join(out, 'jot-firefox-1.0.1.zip')} . -x Packaged.*`,
      'git ls-files -co --exclude-standard',
      'zip -q -@ ' + calls[5][1][2],
      expect.stringMatching(/^npx web-ext sign --source-dir .*dist\/bex-firefox --artifacts-dir .* --channel unlisted --upload-source-code .*source\.zip$/),
      `cp -a ${out} ${path.join(releases, 'current/extension')}`
    ])
    expect(calls[2][2].cwd).toBe(path.join(repo.real, 'dist/bex-chrome'))
    expect(calls[3][2].cwd).toBe(path.join(repo.real, 'dist/bex-firefox'))
    // Only the listed files that exist go into the source archive.
    expect(calls[5][2]).toMatchObject({ cwd: repo.real, input: 'package.json' })
    // The keys reach web-ext through its environment, never its arguments.
    expect(calls[6][2].env).toMatchObject({ WEB_EXT_API_KEY: 'issuer', WEB_EXT_API_SECRET: 'secret', PATH: process.env.PATH })
    expect(calls[6][1].join(' ')).not.toContain('secret')
    expect(calls[0][2].env).toBe(process.env)
    expect(calls[7][2]).toMatchObject({ cwd: repo.real, env: process.env })

    expect(fetches.map(({ url, method }) => [method, url])).toEqual([
      ['POST', 'https://oauth2.googleapis.com/token'],
      ['POST', 'https://chromewebstore.googleapis.com/upload/v2/publishers/pub1/items/item1:upload'],
      ['POST', 'https://chromewebstore.googleapis.com/v2/publishers/pub1/items/item1:publish']
    ])
    const { grant_type: grant, assertion } = Object.fromEntries(fetches[0].body)
    expect(grant).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [head, claim, signature] = assertion.split('.')
    expect(verify('sha256', `${head}.${claim}`, publicKey, Buffer.from(signature, 'base64url'))).toBe(true)
    expect(JSON.parse(Buffer.from(claim, 'base64url'))).toMatchObject({
      iss: 'jot@project.test', scope: 'https://www.googleapis.com/auth/chromewebstore', aud: 'https://oauth2.googleapis.com/token'
    })
    expect(fetches[1].headers).toEqual({ Authorization: 'Bearer token' })
    expect(fetches[1].body.toString()).toBe('zipped')
    expect(fetches[2].headers).toEqual({ Authorization: 'Bearer token' })
    expect(printed()).toContain('chrome: PENDING_REVIEW')
    expect(printed()).toContain(`extension: 1.0.1 published to ${out}`)
  })

  it('self-hosts a signed add-on without an update manifest when the site has no address', async () => {
    const release = await main(['--no-build'], { ...FIREFOX, FIREFOX_ADDON_ID: 'jot@example.org', JOT_RELEASES: releases })
    expect(release.firefox.xpi).toBe('jot-firefox-1.0.0.xpi')
    expect(readdirSync(out).sort()).toEqual(['extension.json', 'jot-chrome-1.0.0.zip', 'jot-firefox-1.0.0.xpi', 'jot-firefox-1.0.0.zip'])
    expect(commands()).not.toContain('yarn build:chrome')
    expect(printed()).toContain('chrome: not uploaded')
  })

  it('leaves a listed add-on with Mozilla, keeping no signed copy', async () => {
    const release = await main(['--no-build'], { ...FIREFOX, AMO_CHANNEL: 'listed', FIREFOX_LISTING_URL: 'https://amo/listed', JOT_RELEASES: releases })
    expect(release.firefox).toEqual({ store_url: 'https://amo/listed', xpi: null, zip: 'jot-firefox-1.0.0.zip' })
    // Mozilla's review can take days, so it is not waited for.
    expect(commands().find((line) => line.startsWith('npx'))).toMatch(/--channel listed .*--approval-timeout 0$/)
    expect(existsSync(path.join(out, 'updates.json'))).toBe(false)
    expect(readdirSync(os.tmpdir())).toEqual([])
  })

  it('only packages without credentials, and sets no update address in the built manifest', async () => {
    writeJsonAt(repoFile('dist/bex-firefox/manifest.json'), { name: 'Jot' })
    const release = await main([], { JOT_EXTENSION_DIR: out, JOT_PUBLIC_URL: 'https://jot.example' })
    expect(release.firefox.xpi).toBeNull()
    expect(readJsonAt(repoFile('dist/bex-firefox/manifest.json'))).toEqual({ name: 'Jot', browser_specific_settings: { gecko: {} } })
    expect(commands()).toEqual([
      'yarn build:chrome',
      'yarn build:firefox',
      `zip -qr ${path.join(out, 'jot-chrome-1.0.0.zip')} . -x Packaged.*`,
      `zip -qr ${path.join(out, 'jot-firefox-1.0.0.zip')} . -x Packaged.*`
    ])
    expect(fetch).not.toHaveBeenCalled()
    expect(printed()).toContain('firefox: not signed')
    expect(printed()).toContain('chrome: not uploaded')
  })

  it('skips the stores it is told to, even with their credentials', async () => {
    const release = await main(['--no-build', '--skip-firefox', '--skip-chrome'], { ...FIREFOX, ...CHROME, JOT_RELEASES: releases })
    expect(release.firefox.xpi).toBeNull()
    expect(commands().some((line) => line.startsWith('npx') || line.startsWith('git'))).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('waits while the Chrome Web Store reads the package', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      chromeStore({ access_token: 't' }, { uploadState: 'IN_PROGRESS' }, { lastAsyncUploadState: 'IN_PROGRESS' }, { lastAsyncUploadState: 'SUCCEEDED' }, { state: 'PUBLISHED' })
      const done = main(['--no-build'], { ...CHROME, JOT_RELEASES: releases })
      await vi.runAllTimersAsync()
      await done
    } finally {
      vi.useRealTimers()
    }
    expect(fetches.map(({ url }) => url.split(':').at(-1))).toEqual([expect.any(String), 'upload', 'fetchStatus', 'fetchStatus', 'publish'])
    expect(printed()).toContain('chrome: PUBLISHED')
  })

  it.each([
    [[{ status: 400, error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }], 'chrome: no access token (Invalid JWT Signature.)'],
    [[{}], 'chrome: no access token (unknown error)'],
    [[{ access_token: 't' }, { status: 400, error: { message: 'The version must be raised.' } }], 'chrome: upload failed: The version must be raised.'],
    [[{ access_token: 't' }, { uploadState: 'FAILED' }], 'chrome: upload failed: FAILED'],
    [[{ access_token: 't' }, { uploadState: 'SUCCEEDED' }, { status: 500 }], 'chrome: publish failed: status 500'],
    [[{ access_token: 't' }, { uploadState: 'SUCCEEDED' }, { state: 'REJECTED' }], 'chrome: publish failed: REJECTED']
  ])('fails when the Chrome Web Store answers %j, with the packages on the site all the same', async (answers, message) => {
    chromeStore(...answers)
    await expect(main(['--no-build'], { ...CHROME, JOT_RELEASES: releases })).rejects.toThrow(message)
    expect(readJsonAt(path.join(out, 'extension.json')).version).toBe('1.0.0')
  })

  it('checks the Chrome credentials, changing nothing', async () => {
    chromeStore({ access_token: 't' }, {
      publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ deployPercentage: 100, crxVersion: '1.0.0' }] },
      submittedItemRevisionStatus: { state: 'PENDING_REVIEW' }
    })
    await main(['--check-chrome'], CHROME)
    expect(fetches[1]).toMatchObject({ method: 'GET', url: 'https://chromewebstore.googleapis.com/v2/publishers/pub1/items/item1:fetchStatus' })
    expect(printed()).toBe('chrome: the credentials work. Published: PUBLISHED 1.0.0. Submitted: PENDING_REVIEW.')
    expect(commands()).toEqual([])
    await expect(main(['--check-chrome'], {})).rejects.toThrow('CWS_PUBLISHER_ID')
    await expect(main(['--check-chrome'], { ...CHROME, CWS_SERVICE_ACCOUNT_KEY: '/nowhere/key.json' })).rejects.toThrow('no service account key at /nowhere/key.json')
  })

  it('stops when a build fails', async () => {
    toolchain({ fail: 'yarn' })
    await expect(main([], { JOT_RELEASES: releases })).rejects.toThrow('yarn failed with status 1')
    expect(commands()).toEqual(['yarn build:chrome'])
  })

  it('stops when the source archive for Mozilla cannot be made', async () => {
    spawnSync.mockImplementation((cmd, args) => (cmd === 'git'
      ? { status: 0, stdout: 'package.json\n' }
      : { status: cmd === 'zip' && args[0] === '-q' ? 12 : 0 }))
    await expect(main(['--no-build'], { ...FIREFOX, JOT_RELEASES: releases })).rejects.toThrow('zip of the source failed')
  })

  it('stops when signing produces no add-on', async () => {
    toolchain({ xpi: false })
    await expect(main(['--no-build'], { ...FIREFOX, JOT_RELEASES: releases })).rejects.toThrow('firefox: signing produced no .xpi')
  })

  it('runs as a script, reporting a failure and exiting 1', async () => {
    const argv = process.argv
    process.argv = [process.execPath, EXTENSION, '--bump', 'huge']
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.resetModules()
      await import('../../deploy/extension.mjs')
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/^extension: --bump takes patch, minor, major/))
    } finally {
      process.argv = argv
    }
  })
})


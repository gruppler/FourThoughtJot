// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { EventEmitter, once } from 'node:events'
import http from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newestCopy, run } from '../../deploy/docker.mjs'
import { CHECK_MS, compareVersions, createUpdater } from '../../deploy/update.mjs'
import { config, createServer, exitForNew, start } from '../../deploy/serve.mjs'
import { server as msw } from '../msw/server.js'

// Lets a test make one file operation fail, or a command run out of time.
const trouble = vi.hoisted(() => ({ files: null, slow: null }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original()
  const wrap = (name) => (...args) => (trouble.files?.(name, ...args) ? Promise.reject(new Error('disk trouble')) : real[name](...args))
  return { ...real, rename: wrap('rename'), rm: wrap('rm') }
})
vi.mock('node:child_process', async (original) => {
  const real = await original()
  return { ...real, execFile: (file, args, options, done) => real.execFile(file, args, { ...options, timeout: args[0] === trouble.slow ? 200 : options.timeout }, done) }
})

const HERE = join(import.meta.dirname, '../..')
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.test' }
const log = { log () {}, error () {} }

let dir, upstream, repo, env
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const file = (path, text) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text) }
const served = (root = join(repo, 'dist/pwa')) => readFileSync(join(root, 'index.html'), 'utf8')

/** Commits version `v` upstream, tagged unless `tag` is false. */
function release (v, { tag = true, serve } = {}) {
  file(join(upstream, 'package.json'), JSON.stringify({ version: v }))
  file(join(upstream, 'src/changelog.json'), JSON.stringify({ releases: [{ version: v, changes: [{ type: 'added', description: `In ${v}.` }] }, { version: '1.0.0', changes: [] }] }))
  if (serve) file(join(upstream, 'deploy/serve.mjs'), serve)
  git(upstream, 'add', '-A')
  git(upstream, 'commit', '-q', '-m', v)
  if (tag) git(upstream, 'tag', '-a', `v${v}`, '-m', v)
}

const updater = (options = {}) => createUpdater({ repo, root: join(repo, 'dist/pwa'), env, log, ...options })

async function update (jot, target) {
  const answer = await jot.apply(target)
  expect(answer.error).toBeUndefined()
  return answer.done
}

beforeAll(() => msw.close())
afterAll(() => msw.listen({ onUnhandledRequest: 'error' }))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jot-update-'))
  upstream = join(dir, 'upstream')
  repo = join(dir, 'jot')
  mkdirSync(upstream)
  git(upstream, 'init', '-q', '-b', 'main')
  cpSync(join(HERE, 'deploy/serve.mjs'), join(upstream, 'deploy/serve.mjs'), { recursive: true })
  cpSync(join(HERE, 'deploy/update.mjs'), join(upstream, 'deploy/update.mjs'))
  file(join(upstream, '.gitignore'), 'dist\n.env\n')
  release('1.0.0')
  git(dir, 'clone', '-q', upstream, repo)
  file(join(repo, 'dist/pwa/index.html'), 'app 1.0.0')
  file(join(repo, 'dist/pwa/version.json'), '{"version":"1.0.0"}')
  // A yarn that builds in an instant, found first on the PATH after Node's own folder.
  const bin = join(dir, 'bin')
  file(join(bin, 'yarn'), `#!/bin/sh
echo "$PWD $*" >> "${dir}/yarn.log"
if [ "$1" = build:pwa ]; then
  test -e "${dir}/slow" && exec sleep 10
  test -e "${dir}/dirty" && echo '{"version":"1.0.0"} ' > "${repo}/package.json"
  test -e "${dir}/fail" && { echo "Build error: no luck" >&2; exit 1; }
  v=$(sed 's/.*"version":"\\([^"]*\\)".*/\\1/' package.json)
  mkdir -p dist/pwa && echo "{\\"version\\":\\"$v\\"}" > dist/pwa/version.json && printf "app $v" > dist/pwa/index.html
  if [ -e "${dir}/version" ]; then cp "${dir}/version" dist/pwa/version.json; fi
fi
`)
  chmodSync(join(bin, 'yarn'), 0o755)
  // Node's folder comes first and may hold a real yarn, so this Node runs from a link beside none.
  symlinkSync(process.execPath, join(bin, 'node'))
  vi.spyOn(process, 'execPath', 'get').mockReturnValue(join(bin, 'node'))
  env = { ...GIT_ENV, PATH: `${bin}:/usr/bin:/bin` }
})
afterEach(() => {
  trouble.files = trouble.slow = null
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('compareVersions', () => {
  it('compares by number, with or without the v', () => {
    expect(['v1.10.0', '1.2.0', 'v1.2.10'].sort(compareVersions)).toEqual(['1.2.0', 'v1.2.10', 'v1.10.0'])
  })

  it('reads a missing part as zero', () => {
    expect(compareVersions('1', '1.0.0')).toBe(0)
    expect(compareVersions('1', '1.1.0')).toBeLessThan(0)
    expect(compareVersions('1.1.0', '1')).toBeGreaterThan(0)
  })
})

describe('checking', () => {
  it('finds the newest release on main, with what it brings, leaving the checkout alone', async () => {
    release('1.1.0')
    release('1.2.0', { tag: false })
    git(upstream, 'checkout', '-q', '-b', 'side')
    release('9.0.0')
    git(upstream, 'checkout', '-q', 'main')
    const jot = updater()
    await jot.check()
    expect(await jot.status()).toMatchObject({ version: '1.0.0', latest: 'v1.1.0', update_available: true, can_apply: true, blockers: [], check_error: null, step: null })
    expect((await jot.status()).releases.map((r) => r.version)).toEqual(['1.1.0'])
    expect(git(repo, 'tag')).toBe('v1.0.0')
  })

  it('is up to date on the newest, and forgets a withdrawn release', async () => {
    release('1.1.0')
    const jot = updater()
    await jot.check()
    git(upstream, 'tag', '-d', 'v1.1.0')
    await jot.check()
    expect(await jot.status()).toMatchObject({ latest: 'v1.0.0', update_available: false, can_apply: false })
  })

  it('says why it could not check, and then installs nothing', async () => {
    release('1.1.0')
    const jot = updater()
    await jot.check()
    rmSync(upstream, { recursive: true })
    await jot.check()
    const status = await jot.status()
    expect(status.check_error).toBeTruthy()
    expect(status.can_apply).toBe(false)
    expect((await jot.apply('v1.1.0')).error).toBeTruthy()
  })

  it('names what blocks an update', async () => {
    release('1.1.0')
    git(repo, 'checkout', '-q', '-b', 'mine')
    writeFileSync(join(repo, 'package.json'), '{"version":"1.0.0","mine":1}')
    const jot = updater({ root: join(dir, 'elsewhere') })
    await jot.check()
    const { blockers, can_apply: can } = await jot.status()
    expect(can).toBe(false)
    expect(blockers.join(' ')).toMatch(/branch mine.*local changes.*JOT_ROOT/)
    git(repo, 'commit', '-qam', 'mine')
    await jot.check()
    expect((await jot.status()).blockers.join(' ')).toMatch(/commits the release does not/)
  })

  it('cannot update a copy without its own Git checkout, even inside another', async () => {
    const plain = join(repo, 'plain')
    file(join(plain, 'package.json'), '{"version":"1.0.0"}')
    const jot = createUpdater({ repo: plain, root: join(plain, 'dist/pwa'), env, log })
    await jot.check()
    expect(await jot.status()).toMatchObject({ update_available: false, blockers: [expect.stringMatching(/not installed with Git/)] })
  })
})

describe('checking, less usual', () => {
  it('has nothing to offer before a release, and knows no version of an empty folder', async () => {
    git(upstream, 'tag', '-d', 'v1.0.0')
    const jot = updater()
    await jot.check()
    expect(await jot.status()).toMatchObject({ latest: null, update_available: false, check_error: null })
    const outside = createUpdater({ repo: dir, root: join(dir, 'none'), env, log })
    await outside.check()
    expect(await outside.status()).toMatchObject({ version: '0.0.0', last_result: null, blockers: [expect.stringMatching(/not installed with Git/)] })
    expect(await createUpdater({ repo: dir, root: dir, data: join(dir, 'data'), env, log }).status()).toMatchObject({ latest: null })
  })

  it('names a detached checkout, a folder it may not write to, and a missing Yarn, and then installs nothing', async () => {
    release('1.1.0')
    git(upstream, 'rm', '-q', 'src/changelog.json')
    git(upstream, 'commit', '-qm', 'no notes')
    git(upstream, 'tag', '-f', '-a', 'v1.1.0', '-m', 'v1.1.0')
    git(repo, 'checkout', '-q', '--detach')
    file(join(dir, 'bin/yarn'), '#!/bin/sh\nexit 1\n')
    chmodSync(join(repo, 'dist'), 0o555)
    try {
      const jot = updater()
      const { error } = await jot.apply('v1.1.0')
      expect(error).toMatch(/not on the main branch.*may not write.*Yarn was not found/)
      expect((await jot.status()).releases).toEqual([])
    } finally {
      chmodSync(join(repo, 'dist'), 0o755)
    }
  })

  it('looks at once and every six hours, but not during an update', async () => {
    release('1.1.0')
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const jot = updater()
    const checked = async () => (await jot.status()).checked_at
    jot.watch()
    await vi.waitFor(async () => expect(await checked()).toBeTruthy(), 5000)
    const first = await checked()
    vi.advanceTimersByTime(CHECK_MS)
    await vi.waitFor(async () => expect(await checked()).not.toBe(first), 5000)
    const { done } = await jot.apply('v1.1.0')
    const during = await checked()
    vi.advanceTimersByTime(CHECK_MS)
    await done
    expect(await checked()).toBe(during)
    jot.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('updating', () => {
  it('builds apart, then moves the checkout and the served build to the release', async () => {
    release('1.1.0')
    file(join(repo, '.env'), 'X=1')
    file(join(repo, 'dist/pwa/extension/jot.zip'), 'zip')
    const restart = vi.fn()
    const jot = updater({ restart })
    expect(await update(jot, 'v1.1.0')).toMatchObject({ ok: true, from: '1.0.0', target: 'v1.1.0', restart_needed: false })
    expect(served()).toBe('app 1.1.0')
    expect(readFileSync(join(repo, 'dist/pwa/extension/jot.zip'), 'utf8')).toBe('zip')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(git(upstream, 'rev-parse', 'v1.1.0^{commit}'))
    expect(git(repo, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(readdirSync(join(repo, 'dist'))).toEqual(['pwa'])
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1)
    // The server's own files did not change.
    expect(restart).not.toHaveBeenCalled()
    // A server started again still knows how it went.
    expect(await updater().status()).toMatchObject({ version: '1.1.0', last_result: { ok: true, target: 'v1.1.0' } })
    expect(readFileSync(join(dir, 'yarn.log'), 'utf8')).not.toContain(`${repo} install`)
  })

  it('restarts when the server changed, or says to', async () => {
    const serve = readFileSync(join(HERE, 'deploy/serve.mjs'), 'utf8')
    release('1.1.0', { serve: serve + '\n// one\n' })
    const restart = vi.fn()
    expect((await update(updater({ restart }), 'v1.1.0')).restart_needed).toBe(false)
    expect(restart).toHaveBeenCalledTimes(1)
    release('1.2.0', { serve: serve + '\n// two\n' })
    expect((await update(updater(), 'v1.2.0')).restart_needed).toBe(true)
  })

  it('leaves everything as it was when the build fails', async () => {
    release('1.1.0')
    const before = git(repo, 'rev-parse', 'HEAD')
    file(join(dir, 'fail'), '')
    const jot = updater()
    expect(await update(jot, 'v1.1.0')).toMatchObject({ ok: false, error: expect.stringContaining('no luck') })
    expect(served()).toBe('app 1.0.0')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
    expect(readdirSync(join(repo, 'dist'))).toEqual(['pwa'])
    expect(await jot.status()).toMatchObject({ step: null, can_apply: true, last_result: { ok: false } })
  })

  it('does not install a release whose server does not start', async () => {
    release('1.1.0', { serve: 'throw new Error("broken server")\n' })
    expect(await update(updater(), 'v1.1.0')).toMatchObject({ ok: false, error: expect.stringContaining('broken server') })
    expect(served()).toBe('app 1.0.0')
  })

  it('moves the link where releases are kept beside it, and keeps the newest three', async () => {
    release('1.1.0')
    const releases = join(dir, 'releases')
    for (const name of ['20260101-000000', '20260102-000000', '20260103-000000']) cpSync(join(repo, 'dist/pwa'), join(releases, name), { recursive: true })
    const root = join(releases, 'current')
    symlinkSync(join(releases, '20260103-000000'), root)
    expect((await update(updater({ root }), 'v1.1.0')).ok).toBe(true)
    expect(served(root)).toBe('app 1.1.0')
    expect(readlinkSync(root)).not.toContain('20260103')
    expect(readdirSync(releases)).toHaveLength(4)
    expect(existsSync(join(releases, '20260101-000000'))).toBe(false)
  })

  it('never drops the release it has just made, whatever the names beside it', async () => {
    release('1.1.0')
    const releases = join(dir, 'releases')
    for (const name of ['20990101-000000', '20990102-000000', '20990103-000000']) cpSync(join(repo, 'dist/pwa'), join(releases, name), { recursive: true })
    const root = join(releases, 'current')
    symlinkSync(join(releases, '20990103-000000'), root)
    expect((await update(updater({ root }), 'v1.1.0')).ok).toBe(true)
    expect(served(root)).toBe('app 1.1.0')
  })

  it('installs where nothing was built yet', async () => {
    release('1.1.0')
    rmSync(join(repo, 'dist/pwa'), { recursive: true })
    expect((await update(updater(), 'v1.1.0')).ok).toBe(true)
    expect(served()).toBe('app 1.1.0')
  })

  it('puts the checkout and the build back when the new one cannot take their place', async () => {
    release('1.1.0')
    const before = git(repo, 'rev-parse', 'HEAD')
    trouble.files = (name, from) => name === 'rename' && from.endsWith('.update-v1.1.0/dist/pwa')
    expect(await update(updater(), 'v1.1.0')).toMatchObject({ ok: false, error: 'disk trouble' })
    expect(served()).toBe('app 1.0.0')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
    rmSync(join(repo, 'dist/pwa'), { recursive: true })
    expect((await update(updater(), 'v1.1.0')).ok).toBe(false)
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
  })

  it('says when it cannot clear up or note how it went', async () => {
    release('1.1.0')
    mkdirSync(join(repo, '.git/jot-update.json'))
    let clearings = 0
    trouble.files = (name, path) => name === 'rm' && path.endsWith('.update-v1.1.0') && ++clearings > 1
    const error = vi.fn()
    const jot = updater({ log: { log () {}, error } })
    expect((await update(jot, 'v1.1.0')).ok).toBe(true)
    expect(error.mock.calls.flat()).toEqual(['jot: disk trouble', expect.stringMatching(/EISDIR/)])
    expect(await jot.status()).toMatchObject({ step: null, last_result: null })
  })

  it('refuses a build of another version', async () => {
    release('1.1.0')
    file(join(dir, 'version'), '{"version":"1.0.9"}')
    expect((await update(updater(), 'v1.1.0')).error).toContain('version 1.0.9, not v1.1.0')
    file(join(dir, 'version'), '{}')
    expect((await update(updater(), 'v1.1.0')).error).toContain('version unknown')
    expect(served()).toBe('app 1.0.0')
  })

  it('leaves alone a checkout someone changed during the build', async () => {
    release('1.1.0')
    file(join(dir, 'dirty'), '')
    expect((await update(updater(), 'v1.1.0')).error).toContain('local changes')
    expect(served()).toBe('app 1.0.0')
  })

  it('gives up on a build that does not end', async () => {
    release('1.1.0')
    file(join(dir, 'slow'), '')
    trouble.slow = 'build:pwa'
    expect((await update(updater(), 'v1.1.0')).error).toBe('yarn build:pwa took too long')
  })

  it.each([
    ['never says it is up', 'setInterval(() => {}, 1000)', 'did not start'],
    ['stops without an error', "console.log('No room'); process.exit(1)", 'stopped: No room'],
    ['cannot serve the app', "import http from 'node:http'\nconst s = http.createServer((q, r) => { r.statusCode = 500; r.end() })\ns.listen(0, '127.0.0.1', () => console.log(`jot: serving x on 127.0.0.1:${s.address().port}`))", 'answered 500']
  ])('does not install a release whose server %s', async (_, serve, said) => {
    release('1.1.0', { serve })
    const real = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...args) => real(fn, ms === 20000 ? 1500 : ms, ...args))
    expect((await update(updater(), 'v1.1.0')).error).toContain(said)
    expect(served()).toBe('app 1.0.0')
  })

  it('takes only the newest release, one update at a time', async () => {
    release('1.1.0')
    const jot = updater()
    expect((await jot.apply('v1.0.5')).error).toMatch(/newest/)
    const [first, second] = await Promise.all([jot.apply('v1.1.0'), jot.apply('v1.1.0')])
    expect(second.error).toMatch(/under way/)
    expect((await first.done).ok).toBe(true)
  })
})

describe('in Docker', () => {
  let image, data
  const inDocker = (options = {}) => createUpdater({ repo: image, root: join(image, 'dist/pwa'), data, env: { ...env, JOT_REPOSITORY: upstream }, log, ...options })

  beforeEach(() => {
    image = join(dir, 'image')
    data = join(dir, 'data')
    mkdirSync(data)
    cpSync(join(HERE, 'deploy/serve.mjs'), join(image, 'deploy/serve.mjs'), { recursive: true })
    cpSync(join(HERE, 'deploy/update.mjs'), join(image, 'deploy/update.mjs'))
    cpSync(join(repo, 'dist/pwa'), join(image, 'dist/pwa'), { recursive: true })
  })

  it('installs a release beside the image, which stays as it was', async () => {
    release('1.1.0')
    const restart = vi.fn()
    const jot = inDocker({ restart })
    await jot.check()
    expect(await jot.status()).toMatchObject({ version: '1.0.0', latest: 'v1.1.0', can_apply: true, blockers: [] })
    expect(await newestCopy(image, data)).toBe(image)
    expect(await update(jot, 'v1.1.0')).toMatchObject({ ok: true, restart_needed: false })
    expect(restart).toHaveBeenCalledTimes(1)
    // Not over until the new server answers.
    expect((await jot.status()).step).toBe('installing')
    expect(served(join(image, 'dist/pwa'))).toBe('app 1.0.0')
    const copy = await newestCopy(image, data)
    expect(copy).toBe(join(data, 'releases/v1.1.0'))
    expect(served(join(copy, 'dist/pwa'))).toBe('app 1.1.0')
    expect(readdirSync(data).sort()).toEqual(['current', 'jot-update.json', 'releases', 'repo.git'])

    // The new server, updating again, keeps only what runs and what comes next.
    release('1.2.0')
    release('1.3.0')
    const next = inDocker({ repo: copy, root: join(copy, 'dist/pwa') })
    expect(await next.status()).toMatchObject({ version: '1.1.0', step: null, last_result: { ok: true, target: 'v1.1.0' } })
    expect(await update(next, 'v1.3.0')).toMatchObject({ ok: true, restart_needed: true })
    expect(readdirSync(join(data, 'releases')).sort()).toEqual(['v1.1.0', 'v1.3.0'])
    release('1.4.0')
    const last = await newestCopy(image, data)
    expect((await update(inDocker({ repo: last, root: join(last, 'dist/pwa') }), 'v1.4.0')).ok).toBe(true)
    expect(readdirSync(join(data, 'releases')).sort()).toEqual(['v1.3.0', 'v1.4.0'])
  })

  it('keeps running what it ran when a release fails', async () => {
    release('1.1.0', { serve: 'throw new Error("broken server")\n' })
    const restart = vi.fn()
    expect(await update(inDocker({ restart }), 'v1.1.0')).toMatchObject({ ok: false, error: expect.stringContaining('broken server') })
    expect(restart).not.toHaveBeenCalled()
    expect(await newestCopy(image, data)).toBe(image)
  })

  it('says so when it cannot write to its volume', async () => {
    const jot = inDocker({ data: join(dir, 'missing') })
    await jot.check()
    expect(await jot.status()).toMatchObject({ can_apply: false, blockers: [expect.stringMatching(/may not write/)] })
  })

  it('runs the image again once that is as new, or the volume is gone', async () => {
    file(join(data, 'releases/v1.1.0/dist/pwa/version.json'), '{"version":"1.1.0"}')
    symlinkSync('releases/v1.1.0', join(data, 'current'))
    expect(await newestCopy(image, data)).toBe(join(data, 'releases/v1.1.0'))
    expect(await newestCopy(image, undefined)).toBe(image)
    file(join(image, 'dist/pwa/version.json'), '{"version":"1.1.0"}')
    expect(await newestCopy(image, data)).toBe(image)
  })

  it('runs the image when the volume holds nothing it can read, and the volume when the image names no version', async () => {
    mkdirSync(join(data, 'releases/v1.1.0'), { recursive: true })
    symlinkSync('releases/v1.1.0', join(data, 'current'))
    expect(await newestCopy(image, data)).toBe(image)
    const version = join(data, 'releases/v1.1.0/dist/pwa/version.json')
    file(version, '{}')
    expect(await newestCopy(image, data)).toBe(image)
    file(version, '{"version":"1.1.0"}')
    rmSync(join(image, 'dist/pwa/version.json'))
    expect(await newestCopy(image, data)).toBe(join(data, 'releases/v1.1.0'))
  })

  it('stops before starting a server when the container is stopped at once', async () => {
    const signals = new EventEmitter()
    const done = run({ image, env, signals, stdio: 'ignore' })
    signals.emit('SIGTERM', 'SIGTERM')
    expect(await done).toBe(0)
  })

  it('fails when its server is killed', async () => {
    file(join(image, 'deploy/serve.mjs'), "process.kill(process.pid, 'SIGKILL')\nsetInterval(() => {}, 1000)\n")
    expect(await run({ image, env, stdio: 'ignore' })).toBe(1)
  })

  it('runs when it is what Node was started with, and exits as its server did', async () => {
    file(join(data, 'releases/v99.0.0/dist/pwa/version.json'), '{"version":"99.0.0"}')
    file(join(data, 'releases/v99.0.0/deploy/serve.mjs'), 'process.exit(4)\n')
    symlinkSync('releases/v99.0.0', join(data, 'current'))
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {})
    vi.stubEnv('JOT_DATA', data)
    const saved = process.argv
    process.argv = [process.execPath, join(HERE, 'deploy/docker.mjs')]
    try {
      vi.resetModules()
      await import('../../deploy/docker.mjs')
      expect(exit).toHaveBeenCalledWith(4)
    } finally {
      process.argv = saved
      vi.unstubAllEnvs()
    }
  })

  it('starts the new copy after an update, and passes on any other exit', async () => {
    const started = join(dir, 'started')
    const server = (name, code) => `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(started)}, '${name} ' + (process.env.JOT_LAUNCHER === String(process.ppid)) + '\\n')\n${code}\n`
    // The image's server installs 1.1.0, then exits to be replaced.
    file(join(data, 'releases/v1.1.0/dist/pwa/version.json'), '{"version":"1.1.0"}')
    file(join(data, 'releases/v1.1.0/deploy/serve.mjs'), server('new', 'process.exit(3)'))
    file(join(image, 'deploy/serve.mjs'), server('image', `import { symlinkSync } from 'node:fs'\nsymlinkSync('releases/v1.1.0', ${JSON.stringify(join(data, 'current'))})\nprocess.exit(75)`))
    expect(await run({ image, env: { ...env, JOT_DATA: data }, stdio: 'ignore' })).toBe(3)
    expect(readFileSync(started, 'utf8')).toBe('image true\nnew true\n')
  })

  it('stops with its server when the container is stopped', async () => {
    const ready = join(dir, 'ready')
    file(join(image, 'deploy/serve.mjs'), `import { writeFileSync } from 'node:fs'\nprocess.on('SIGTERM', () => process.exit(0))\nsetInterval(() => {}, 1000)\nwriteFileSync(${JSON.stringify(ready)}, '')\n`)
    const signals = new EventEmitter()
    const done = run({ image, env, signals, stdio: 'ignore' })
    await vi.waitFor(() => expect(existsSync(ready)).toBe(true), 5000)
    signals.emit('SIGTERM', 'SIGTERM')
    expect(await done).toBe(0)
    expect(signals.listenerCount('SIGTERM')).toBe(0)
  })
})

describe('/jot/update/', () => {
  let node, account, asked, jot, fake
  const listen = async (srv) => {
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    return `http://127.0.0.1:${srv.address().port}`
  }
  const call = async (action, { method = 'GET', headers = {}, body } = {}) => {
    const res = await fetch(`${jot.url}/jot/update/${action}`, { method, headers: { cookie: 'session=abc', ...headers }, body })
    return { status: res.status, data: await res.json() }
  }

  beforeEach(async () => {
    account = { authority: 'admin', csrf_token: 'token' }
    asked = []
    node = http.createServer((req, res) => {
      asked.push(req)
      res.writeHead(account ? 200 : 401, { 'content-type': 'application/json' })
      res.end(JSON.stringify(account ?? {}))
    })
    const url = await listen(node)
    fake = { status: vi.fn(async () => ({ version: '1.0.0' })), check: vi.fn(async () => {}), apply: vi.fn(async () => ({ started: true })) }
    const srv = createServer({ ...config({ JOT_NODE: url, JOT_ROOT: join(repo, 'dist/pwa') }), updater: fake })
    jot = { srv, url: await listen(srv) }
  })
  afterEach(() => { jot.srv.close(); node.close() })

  it('answers an administrator, asking the node with the visitor\'s cookie', async () => {
    expect(await call('status')).toEqual({ status: 200, data: { version: '1.0.0' } })
    expect(asked[0].url).toBe('/api/account')
    expect(asked[0].headers.cookie).toBe('session=abc')
  })

  it('refuses anyone else', async () => {
    account = { authority: 'member', csrf_token: 'token' }
    expect((await call('status')).status).toBe(403)
    expect((await call('apply', { method: 'POST', headers: { 'x-rhizome-csrf': 'token' }, body: '{"target":"v1.1.0"}' })).status).toBe(403)
    account = null
    expect((await call('status')).status).toBe(403)
    expect(fake.apply).not.toHaveBeenCalled()
  })

  it('takes a write only with the session\'s CSRF token', async () => {
    const body = '{"target":"v1.1.0"}'
    expect((await call('apply', { method: 'POST', body })).status).toBe(403)
    expect((await call('check', { method: 'POST', headers: { 'x-rhizome-csrf': 'other' } })).status).toBe(403)
    expect((await call('apply')).status).toBe(405)
    expect(fake.apply).not.toHaveBeenCalled()
    expect((await call('apply', { method: 'POST', headers: { 'x-rhizome-csrf': 'token' }, body })).status).toBe(202)
    expect(fake.apply).toHaveBeenCalledWith('v1.1.0')
  })

  it('passes on why an update cannot start', async () => {
    fake.apply.mockResolvedValue({ error: 'Not now.' })
    expect(await call('apply', { method: 'POST', headers: { 'x-rhizome-csrf': 'token' }, body: 'nonsense' })).toEqual({ status: 409, data: { error: 'Not now.', status: { version: '1.0.0' } } })
  })

  it('says so when the node does not answer, and is absent without one', async () => {
    node.closeAllConnections()
    node.close()
    expect((await call('status')).status).toBe(502)
    jot.srv.close()
    const srv = createServer({ ...config({ JOT_ROOT: join(repo, 'dist/pwa') }), updater: fake })
    jot = { srv, url: await listen(srv) }
    expect((await call('status')).status).toBe(404)
  })

  /** Sends `head` as it is, so without what fetch adds; resolves the status line. */
  const raw = (head) => new Promise((resolve, reject) => {
    const socket = connect(jot.srv.address().port, '127.0.0.1', () => socket.write(head))
    socket.once('data', (data) => { resolve(String(data).split('\r\n')[0]); socket.destroy() })
    socket.on('error', reject)
  })

  it('asks Rhizome as well for a visitor who names no host and has no session', async () => {
    account = null
    expect(await raw('GET /jot/update/status HTTP/1.0\r\n\r\n')).toContain('403')
    expect(asked[0].headers.host).toBe(`127.0.0.1:${node.address().port}`)
    expect(asked[0].headers).not.toHaveProperty('cookie')
  })

  it('asks the node it forwards to when no other is named', async () => {
    jot.srv.close()
    const srv = createServer({ ...config({ JOT_RHIZOME: `http://127.0.0.1:${node.address().port}`, JOT_ROOT: join(repo, 'dist/pwa') }), updater: fake })
    jot = { srv, url: await listen(srv) }
    expect((await call('status')).status).toBe(200)
  })

  it('checks when asked, and knows no other action', async () => {
    expect((await call('check', { method: 'POST', headers: { 'x-rhizome-csrf': 'token' } })).status).toBe(200)
    expect(fake.check).toHaveBeenCalledTimes(1)
    expect((await call('remove')).status).toBe(404)
  })

  it('reads no more than a small body', async () => {
    fake.apply.mockResolvedValue({ error: 'No.' })
    await call('apply', { method: 'POST', headers: { 'x-rhizome-csrf': 'token' }, body: JSON.stringify({ target: 'v'.repeat(5000) }) }).catch(() => {})
    expect(fake.apply).toHaveBeenCalledWith(undefined)
  })

  it('says so when it fails itself, or the node answers nonsense or not at all', async () => {
    fake.status.mockRejectedValueOnce(new Error('No room'))
    expect(await call('status')).toEqual({ status: 500, data: { error: 'No room' } })
    node.removeAllListeners('request')
    node.once('request', (req, res) => res.end('<html>'))
    expect((await call('status')).status).toBe(502)
    const real = http.ClientRequest.prototype.setTimeout
    vi.spyOn(http.ClientRequest.prototype, 'setTimeout').mockImplementation(function (ms, fn) { return real.call(this, 50, fn) })
    node.on('request', () => {})
    expect((await call('status')).status).toBe(502)
  })
})

describe('the running server', () => {
  it('looks for releases by itself, and is started again when its parent says it will be', async () => {
    const root = join(repo, 'dist/pwa')
    const { server, stop } = start({
      env: { JOT_PORT: '0', JOT_ROOT: root, JOT_NODE: 'http://127.0.0.1:9', JOT_DATA: join(dir, 'missing'), JOT_LAUNCHER: String(process.ppid) },
      signals: new EventEmitter(),
      log,
      watch: true
    })
    if (!server.listening) await once(server, 'listening')
    stop()
    await once(server, 'close')
  })

  it('exits for its replacement after a moment', () => {
    vi.useFakeTimers()
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {})
    exitForNew()
    expect(exit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5000)
    expect(exit).toHaveBeenCalledWith(75)
  })
})

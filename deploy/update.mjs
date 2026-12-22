// Updates an installed copy of Jot to its newest release, for serve.mjs, as
// Rhizome updates itself. Nothing installs by itself: an administrator of the
// node clicks Update under Admin → Node.
//
// A release is a tag `vX.Y.Z` reachable from the remote's `main`. An update
// builds the release in a worktree of its own and tries it on a spare port
// before the running copy changes, so a failure leaves that copy as it was.
// Then the checkout moves forward to the release and its build takes the
// served one's place.

import { execFile, spawn } from 'node:child_process'
import { access, constants, cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** How often a running server looks for a new release. */
export const CHECK_MS = 6 * 60 * 60 * 1000
/** Exits so that systemd's Restart=on-failure starts the new server. */
export const RESTART_EXIT_CODE = 75
/** Builds kept where `yarn deploy:pwa` made the served one, as it keeps them. */
const KEEP_RELEASES = 3
const RELEASE = /^v\d+\.\d+\.\d+$/
const REFS = 'refs/jot-update'
const MINUTE = 60 * 1000
/** The files the server itself runs from: a change here needs a restart. */
const SERVER_FILES = ['deploy/serve.mjs', 'deploy/update.mjs']

const tail = (text, lines = 5) => String(text ?? '').trim().split('\n').slice(-lines).join('\n')

const parse = (version) => String(version).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
export function compareVersions (a, b) {
  const [x, y] = [parse(a), parse(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

/** Runs a command, resolving its output; rejects with the end of what it said. */
function run (command, args, { cwd, env, timeout }) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env, timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout.trim())
      const said = tail(stderr) || tail(stdout) || error.message
      reject(new Error(error.killed ? `${command} ${args[0]} took too long` : said))
    })
  })
}

const exists = (file) => access(file).then(() => true, () => false)
const readJson = (file) => readFile(file, 'utf8').then(JSON.parse).catch(() => null)

/** Starts the release's own server on a spare port and asks it for the app. */
async function trial (dir, env) {
  const child = spawn(process.execPath, ['deploy/serve.mjs'], {
    cwd: dir,
    env: { ...env, JOT_HOST: '127.0.0.1', JOT_PORT: '0', JOT_ROOT: 'dist/pwa', JOT_UPDATES: 'off' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let output = ''
  let timer
  try {
    const port = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The new server did not start')), 20000)
      const read = (chunk) => {
        output += chunk
        const port = output.match(/ on 127\.0\.0\.1:(\d+)/)?.[1]
        if (port) resolve(port)
      }
      child.stdout.on('data', read)
      child.stderr.on('data', read)
      child.on('error', reject)
      // Node ends a crash with its stack; the line that names the error says more.
      child.on('close', () => reject(new Error(`The new server stopped: ${output.match(/^\w*Error\b.*$/m)?.[0] ?? tail(output)}`)))
    })
    const answer = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(10000) })
    if (!answer.ok) throw new Error(`The new server answered ${answer.status}`)
  } finally {
    clearTimeout(timer)
    child.removeAllListeners('close')
    child.kill()
  }
}

/**
 * Finds and installs releases for the checkout at `repo`, whose build is
 * served from `root`. `env` is the server's environment; `restart` is called
 * once an update that changed the server is in place, where something will
 * start it again.
 */
export function createUpdater ({ repo, root, env = process.env, restart = null, log = console }) {
  const commandEnv = {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('JOT_') && name !== 'NODE_ENV')),
    // Yarn sits beside Node, which a service's PATH may lack.
    PATH: [path.dirname(process.execPath), env.PATH].filter(Boolean).join(path.delimiter),
    GIT_TERMINAL_PROMPT: '0',
    GIT_SSH_COMMAND: env.GIT_SSH_COMMAND || 'ssh -oBatchMode=yes',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0'
  }
  const git = (...args) => run('git', args, { cwd: repo, env: commandEnv, timeout: 2 * MINUTE })
  const gitOk = (...args) => git(...args).then(() => true, () => false)

  let found = { latest: null, blockers: [], releases: [] }
  let checkedAt = null
  let checkError = null
  let step = null
  let checking = null
  let timer = null

  /** The version being served: a build names its own. */
  const servedVersion = async () =>
    (await readJson(path.join(root, 'version.json')))?.version ?? (await readJson(path.join(repo, 'package.json')))?.version ?? '0.0.0'

  // Only a checkout of its own: not a folder inside some other repository.
  async function isCheckout () {
    const top = await git('rev-parse', '--show-toplevel').catch(() => null)
    return top !== null && await realpath(top) === await realpath(repo)
  }

  const resultFile = async () => path.resolve(repo, await git('rev-parse', '--git-common-dir'), 'jot-update.json')
  const tagRef = (tag) => `${REFS}/tags/${tag}`

  async function newestRelease () {
    const refs = await git('for-each-ref', `--merged=${REFS}/main`, '--format=%(refname:lstrip=3)', `${REFS}/tags`)
    return refs.split('\n').filter((tag) => RELEASE.test(tag)).sort(compareVersions).at(-1) ?? null
  }

  /** Why the newest release could not be installed here, in the operator's terms. */
  async function findBlockers (tag) {
    const reasons = []
    const branch = await git('symbolic-ref', '--short', 'HEAD').catch(() => null)
    if (branch !== 'main') reasons.push(branch ? `Jot's folder is on the branch ${branch}, not main.` : "Jot's folder is not on the main branch.")
    if (await git('status', '--porcelain', '--untracked-files=no')) reasons.push("Files in Jot's folder have local changes.")
    const commit = tagRef(tag)
    if (!await gitOk('merge-base', '--is-ancestor', 'HEAD', commit) && !await gitOk('merge-base', '--is-ancestor', commit, 'HEAD')) {
      reasons.push("Jot's folder has commits the release does not.")
    }
    const link = (await lstat(root).catch(() => null))?.isSymbolicLink()
    if (!link && path.resolve(root) !== path.resolve(repo, 'dist/pwa')) reasons.push('Jot is served from a folder it does not manage (JOT_ROOT).')
    if (!await access(path.dirname(root), constants.W_OK).then(() => true, () => false)) reasons.push('Jot may not write to the folder it is served from.')
    if (!await run('yarn', ['--version'], { cwd: repo, env: commandEnv, timeout: MINUTE }).then(() => true, () => false)) {
      reasons.push('Yarn was not found. Run "corepack enable" where Node is installed.')
    }
    return reasons
  }

  /** What `tag` brings beyond `version`, from its own changelog. */
  async function releaseNotes (tag, version) {
    try {
      const { releases } = JSON.parse(await git('show', `${tagRef(tag)}:src/changelog.json`))
      return releases.filter((release) => compareVersions(release.version, version) > 0)
    } catch {
      return []
    }
  }

  async function look () {
    try {
      if (!await isCheckout()) {
        found = { latest: null, releases: [], blockers: ['This copy of Jot was not installed with Git, so it cannot update itself. Rebuild or redeploy it.'] }
        checkError = null
        return
      }
      // Kept apart from the checkout's own branches and tags; a withdrawn release goes.
      await git('fetch', '--quiet', '--no-tags', '--prune', 'origin', `+refs/heads/main:${REFS}/main`, `+refs/tags/v*:${REFS}/tags/v*`)
      const latest = await newestRelease()
      const version = await servedVersion()
      const newer = latest !== null && compareVersions(latest, version) > 0
      found = {
        latest,
        releases: newer ? await releaseNotes(latest, version) : [],
        blockers: newer ? await findBlockers(latest) : []
      }
      checkedAt = new Date().toISOString()
      checkError = null
    } catch (error) {
      checkError = error.message
    }
  }

  /** Asks the remote for releases; calls while one is out share it. */
  function check () {
    checking ??= look().finally(() => { checking = null })
    return checking
  }

  /** What is known now, without asking the remote. */
  async function status () {
    const version = await servedVersion()
    const available = found.latest !== null && compareVersions(found.latest, version) > 0
    return {
      version,
      latest: found.latest,
      update_available: available,
      releases: available ? found.releases : [],
      blockers: found.latest === null || available ? found.blockers : [],
      // A failed check does not vouch for what an earlier one found.
      can_apply: available && !found.blockers.length && !checkError && !step,
      step,
      checked_at: checkedAt,
      check_error: checkError,
      last_result: await resultFile().then(readJson).catch(() => null)
    }
  }

  /** Puts the build at `built` where `root` is served from. */
  async function swap (built) {
    // `yarn extension` publishes these beside the app, outside any release.
    if (await exists(path.join(root, 'extension'))) await cp(path.join(root, 'extension'), path.join(built, 'extension'), { recursive: true })
    if (!(await lstat(root).catch(() => null))?.isSymbolicLink()) {
      const old = `${root}.old`
      await rm(old, { recursive: true, force: true })
      const had = await exists(root)
      if (had) await rename(root, old)
      try {
        await rename(built, root)
      } catch (error) {
        if (had) await rename(old, root)
        throw error
      }
      await rm(old, { recursive: true, force: true })
      return
    }
    // As deploy-pwa.sh: a release folder of its own, and one rename of the link.
    const releases = path.dirname(root)
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14).replace(/^(\d{8})/, '$1-')
    const release = path.join(releases, stamp)
    await cp(built, `${release}.tmp`, { recursive: true })
    await rename(`${release}.tmp`, release)
    await rm(`${root}.new`, { force: true })
    await symlink(release, `${root}.new`)
    await rename(`${root}.new`, root)
    const kept = (await readdir(releases)).filter((name) => /^\d{8}-\d{6}$/.test(name)).sort()
    for (const name of kept.slice(0, -KEEP_RELEASES)) {
      if (name !== stamp) await rm(path.join(releases, name), { recursive: true, force: true })
    }
  }

  async function install (tag) {
    const from = await servedVersion()
    const dir = path.join(repo, 'dist', `.update-${tag}`)
    const result = { target: tag, from, ok: false, error: null, restart_needed: false }
    let restarting = false
    const discard = async () => {
      await gitOk('worktree', 'remove', '--force', dir)
      await rm(dir, { recursive: true, force: true })
      await gitOk('worktree', 'prune')
    }
    try {
      await discard()
      await mkdir(path.dirname(dir), { recursive: true })
      const commit = await git('rev-parse', `${tagRef(tag)}^{commit}`)
      await git('worktree', 'add', '--quiet', '--detach', dir, commit)
      // Build settings of the operator's own.
      if (await exists(path.join(repo, '.env'))) await cp(path.join(repo, '.env'), path.join(dir, '.env'))
      const yarn = (...args) => run('yarn', args, { cwd: dir, env: commandEnv, timeout: 20 * MINUTE })
      await yarn('install', '--frozen-lockfile', '--network-timeout', '600000')
      step = 'building'
      await yarn('build:pwa')
      const built = path.join(dir, 'dist/pwa')
      const version = (await readJson(path.join(built, 'version.json')))?.version
      if (`v${version}` !== tag) throw new Error(`The build says it is version ${version ?? 'unknown'}, not ${tag}`)
      step = 'testing'
      await trial(dir, env)

      step = 'installing'
      // Someone may have worked in the folder during the build.
      const blockers = await findBlockers(tag)
      if (blockers.length) throw new Error(blockers.join(' '))
      const before = await git('rev-parse', 'HEAD')
      await git('merge', '--quiet', '--ff-only', commit)
      try {
        await swap(built)
      } catch (error) {
        await git('reset', '--quiet', '--keep', before)
        throw error
      }
      result.ok = true
      if (!await gitOk('diff', '--quiet', before, 'HEAD', '--', ...SERVER_FILES)) {
        restarting = restart !== null
        result.restart_needed = !restarting
      }
      log.log(`jot: updated from ${from} to ${tag}`)
    } catch (error) {
      result.error = error.message
      log.error(`jot: could not update to ${tag}: ${error.message}`)
    }
    await discard().catch(() => {})
    result.finished_at = new Date().toISOString()
    await resultFile().then((file) => writeFile(file, JSON.stringify(result, null, 2) + '\n')).catch((error) => log.error(`jot: ${error.message}`))
    step = null
    if (restarting) restart()
    return result
  }

  let claimed = false
  /**
   * Starts installing `target`, which must be the newest release. Resolves
   * `{ started }`, or `{ error }` saying why not; `done` settles with the result.
   */
  async function apply (target) {
    if (claimed) return { error: 'An update is already under way.' }
    claimed = true
    let started = false
    try {
      await check()
      const now = await status()
      if (now.check_error) return { error: now.check_error }
      if (!now.update_available || target !== now.latest) return { error: 'That is not the newest release.' }
      if (!now.can_apply) return { error: now.blockers.join(' ') }
      started = true
      step = 'downloading'
      const done = install(target).finally(() => { claimed = false })
      return { started: true, done }
    } finally {
      if (!started) claimed = false
    }
  }

  return {
    status,
    check,
    apply,
    /** Looks for releases now and every `CHECK_MS`. */
    watch () {
      check()
      timer = setInterval(() => { if (!step) check() }, CHECK_MS)
      timer.unref()
    },
    stop () { clearInterval(timer) }
  }
}

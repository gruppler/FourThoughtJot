// Helpers free of `__dirname`, so unit tests can import them.
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'

/** The environment variable that marks a process as started by one e2e run; its value is the run's HOME. */
export const RUN_MARKER = 'JOT_E2E_RUN'
const HOME_PREFIX = 'jot-e2e-rhizome-'

/**
 * Whether `pid` is a process this e2e run started: its `/proc` environment
 * holds `JOT_E2E_RUN=<home>` and its command line contains `command`
 * (`cognicist_server` or `quasar`). False whenever `/proc` cannot be read,
 * such as off Linux or after the process exited, so nothing unproven is
 * ever signalled.
 */
export function ownsProcess (pid, home, command, read = readFileSync) {
  if (!Number.isInteger(pid) || pid <= 0 || !home) return false
  try {
    const environ = read(`/proc/${pid}/environ`, 'utf8').split('\0')
    const cmdline = read(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ')
    return environ.includes(`${RUN_MARKER}=${home}`) && cmdline.includes(command)
  } catch {
    return false
  }
}

/** Whether `home` is a node HOME an e2e run makes: a `jot-e2e-rhizome-*` directory directly in `tmp`. */
export function isRunHome (home, tmp = tmpdir()) {
  if (typeof home !== 'string' || !home) return false
  const full = resolve(home)
  return dirname(full) === resolve(tmp) && basename(full).startsWith(HOME_PREFIX)
}

/** Sends `signal` to the process group led by `pid` when `ownsProcess` proves it is this run's. */
export function signalOwnedGroup (pid, home, command, signal, { read, kill = process.kill.bind(process) } = {}) {
  if (!ownsProcess(pid, home, command, read)) return false
  try {
    kill(-pid, signal)
    return true
  } catch {
    return false
  }
}

const STRIPPED = /^(RHIZOME_|ANTHROPIC_|OPENAI_|UV_|VIRTUAL_ENV)/
const FORWARDED_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']
const LOG_LIMIT = 64 * 1024

/**
 * `source` without anything Rhizome or a model provider would read, with
 * `HOME` set to `home` and `extra` on top. `OPENAI_API_KEY` and
 * `ANTHROPIC_API_KEY` are the only provider variables passed through, and
 * only when set, so the node can serve Iris; every other `OPENAI_*`,
 * `ANTHROPIC_*`, `RHIZOME_*`, `UV_*` and `VIRTUAL_ENV` variable is dropped.
 */
export function cleanEnv (source, home, extra = {}) {
  const env = Object.fromEntries(Object.entries(source).filter(([key]) => !STRIPPED.test(key)))
  for (const key of FORWARDED_KEYS) if (source[key]) env[key] = source[key]
  return { ...env, HOME: home, ...extra }
}

/**
 * Runs `cleanup` (synchronous) once if `proc` gets SIGINT or SIGTERM or exits
 * before the returned release function is called. A signal with no other
 * listener is raised again afterwards, for its default effect; when the
 * runner listens too, it carries on with its own handling.
 */
export function guardCleanup (cleanup, proc = process) {
  let done = false
  const once = () => {
    if (done) return
    done = true
    cleanup()
  }
  const onSignal = (signal) => {
    once()
    release()
    if (proc.listenerCount(signal) === 0) proc.kill(proc.pid, signal)
  }
  const handlers = { SIGINT: () => onSignal('SIGINT'), SIGTERM: () => onSignal('SIGTERM') }
  proc.on('SIGINT', handlers.SIGINT)
  proc.on('SIGTERM', handlers.SIGTERM)
  proc.on('exit', once)
  function release () {
    proc.off('SIGINT', handlers.SIGINT)
    proc.off('SIGTERM', handlers.SIGTERM)
    proc.off('exit', once)
  }
  return release
}

/** `log` with `chunk` appended, keeping only the last 64 KB. */
export function appendCapped (log, chunk) {
  const next = log + chunk
  return next.length > LOG_LIMIT ? next.slice(-LOG_LIMIT) : next
}

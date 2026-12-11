// Pure helpers, free of `__dirname`, so unit tests can import them.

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

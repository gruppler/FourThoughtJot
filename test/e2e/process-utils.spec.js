import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { RUN_MARKER, appendCapped, cleanEnv, escalateGroup, groupAlive, guardCleanup, isRunHome, ownsProcess, signalOwnedGroup, stopOwnedGroup } from '../../e2e/fixtures/process-utils.js'

describe('e2e cleanEnv', () => {
  it('forwards only the two model keys when set and strips the rest', () => {
    const env = cleanEnv({
      PATH: '/bin',
      HOME: '/home/me',
      OPENAI_API_KEY: 'sk-o',
      ANTHROPIC_API_KEY: 'sk-a',
      OPENAI_BASE_URL: 'http://x',
      ANTHROPIC_KEY: 'old',
      RHIZOME_PORT: '4444',
      UV_CACHE_DIR: '/c',
      VIRTUAL_ENV: '/v'
    }, '/tmp/home', { RHIZOME_PORT: '5555' })
    expect(env).toEqual({
      PATH: '/bin',
      HOME: '/tmp/home',
      OPENAI_API_KEY: 'sk-o',
      ANTHROPIC_API_KEY: 'sk-a',
      RHIZOME_PORT: '5555'
    })
  })

  it('leaves out model keys that are unset or empty', () => {
    expect(cleanEnv({ PATH: '/bin', OPENAI_API_KEY: '' }, '/h')).toEqual({ PATH: '/bin', HOME: '/h' })
  })
})

function fakeProcess () {
  const proc = new EventEmitter()
  proc.pid = 42
  proc.kill = vi.fn()
  return proc
}

describe('e2e guardCleanup', () => {
  it('cleans up once on a signal and re-raises it when nobody else listens', () => {
    const proc = fakeProcess()
    const cleanup = vi.fn()
    guardCleanup(cleanup, proc)
    proc.emit('SIGTERM')
    proc.emit('exit')
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(proc.kill).toHaveBeenCalledWith(42, 'SIGTERM')
    expect(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM') + proc.listenerCount('exit')).toBe(0)
  })

  it('leaves the signal to another listener', () => {
    const proc = fakeProcess()
    const other = vi.fn()
    proc.on('SIGINT', other)
    const cleanup = vi.fn()
    guardCleanup(cleanup, proc)
    proc.emit('SIGINT')
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(other).toHaveBeenCalledTimes(1)
    expect(proc.kill).not.toHaveBeenCalled()
  })

  it('cleans up on exit', () => {
    const proc = fakeProcess()
    const cleanup = vi.fn()
    guardCleanup(cleanup, proc)
    proc.emit('exit')
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('does nothing after release', () => {
    const proc = fakeProcess()
    const cleanup = vi.fn()
    guardCleanup(cleanup, proc)()
    proc.emit('exit')
    expect(cleanup).not.toHaveBeenCalled()
    expect(proc.listenerCount('exit')).toBe(0)
  })
})

describe('e2e appendCapped', () => {
  it('keeps the last 64 KB', () => {
    expect(appendCapped('ab', 'cd')).toBe('abcd')
    const log = appendCapped('x'.repeat(64 * 1024), 'END')
    expect(log).toHaveLength(64 * 1024)
    expect(log.endsWith('END')).toBe(true)
  })
})

const HOME = join(tmpdir(), 'jot-e2e-rhizome-abc')

/** A `/proc` reader for one pid with the given environment and argv. */
function procReader (env, argv) {
  return (path) => {
    if (path === '/proc/7/environ') return env.join('\0') + '\0'
    if (path === '/proc/7/cmdline') return argv.join('\0') + '\0'
    throw new Error(`ENOENT ${path}`)
  }
}

describe('e2e ownsProcess', () => {
  const python = ['/r/.venv/bin/python', '-m', 'rhizome.cognicist_server']

  it('is true with the run marker and the expected command', () => {
    const read = procReader(['PATH=/bin', `${RUN_MARKER}=${HOME}`], python)
    expect(ownsProcess(7, HOME, 'cognicist_server', read)).toBe(true)
  })

  it('is false for another run\'s home', () => {
    const read = procReader([`${RUN_MARKER}=${HOME}-other`], python)
    expect(ownsProcess(7, HOME, 'cognicist_server', read)).toBe(false)
  })

  it('is false without the marker', () => {
    const read = procReader(['PATH=/bin', `HOME=${HOME}`], python)
    expect(ownsProcess(7, HOME, 'cognicist_server', read)).toBe(false)
  })

  it('is false for another command', () => {
    const read = procReader([`${RUN_MARKER}=${HOME}`], ['sleep', '300'])
    expect(ownsProcess(7, HOME, 'quasar', read)).toBe(false)
  })

  it('is false when /proc cannot be read', () => {
    const read = () => { throw new Error('EACCES') }
    expect(ownsProcess(7, HOME, 'quasar', read)).toBe(false)
  })

  it('is false without a usable pid or home', () => {
    const read = procReader([`${RUN_MARKER}=${HOME}`], python)
    expect(ownsProcess(undefined, HOME, 'cognicist_server', read)).toBe(false)
    expect(ownsProcess(0, HOME, 'cognicist_server', read)).toBe(false)
    expect(ownsProcess(7, undefined, 'cognicist_server', read)).toBe(false)
  })

  it('reads the real /proc by default and finds no such process', () => {
    expect(ownsProcess(2 ** 30, HOME, 'quasar')).toBe(false)
  })
})

describe('e2e signalOwnedGroup', () => {
  const read = procReader([`${RUN_MARKER}=${HOME}`], ['node', '/x/quasar', 'dev'])

  it('signals the group of an owned process', () => {
    const kill = vi.fn()
    expect(signalOwnedGroup(7, HOME, 'quasar', 'SIGTERM', { read, kill })).toBe(true)
    expect(kill).toHaveBeenCalledWith(-7, 'SIGTERM')
  })

  it('never signals an unproven process', () => {
    const kill = vi.fn()
    expect(signalOwnedGroup(7, `${HOME}-x`, 'quasar', 'SIGTERM', { read, kill })).toBe(false)
    expect(kill).not.toHaveBeenCalled()
  })

  it('reports a failed signal', () => {
    const kill = vi.fn(() => { throw new Error('ESRCH') })
    expect(signalOwnedGroup(7, HOME, 'quasar', 'SIGKILL', { read, kill })).toBe(false)
  })

  it('defaults to the real process.kill', () => {
    expect(signalOwnedGroup(2 ** 30, HOME, 'quasar', 'SIGTERM')).toBe(false)
  })
})

describe('e2e isRunHome', () => {
  const tmp = '/tmp'

  it('accepts a jot-e2e-rhizome directory directly in tmp', () => {
    expect(isRunHome('/tmp/jot-e2e-rhizome-abc', tmp)).toBe(true)
    expect(isRunHome(HOME)).toBe(true)
  })

  it('rejects traversal, nesting, look-alike tmp dirs and other names', () => {
    expect(isRunHome('/tmp/jot-e2e-rhizome-abc/../../home/me', tmp)).toBe(false)
    expect(isRunHome('/tmp/../jot-e2e-rhizome-abc', tmp)).toBe(false)
    expect(isRunHome('/tmp/x/jot-e2e-rhizome-abc', tmp)).toBe(false)
    expect(isRunHome('/tmpfoo/jot-e2e-rhizome-abc', tmp)).toBe(false)
    expect(isRunHome('/tmp/other', tmp)).toBe(false)
    expect(isRunHome('/tmp', tmp)).toBe(false)
  })

  it('rejects a missing home', () => {
    expect(isRunHome(undefined, tmp)).toBe(false)
    expect(isRunHome('', tmp)).toBe(false)
  })
})

/**
 * A `kill` for one process group: signal 0 probes it and SIGKILL ends it.
 * With `survivesTerm`, a member outlives SIGTERM; otherwise the group is gone
 * after `aliveProbes` probes.
 */
function fakeGroup ({ survivesTerm = false, aliveProbes = Infinity } = {}) {
  let alive = true
  let probes = 0
  const kill = vi.fn((target, signal) => {
    if (!alive) throw new Error('ESRCH')
    if (signal === 0) {
      probes++
      if (!survivesTerm && probes > aliveProbes) alive = false
      return true
    }
    if (signal === 'SIGKILL') alive = false
    return true
  })
  return kill
}

describe('e2e group escalation', () => {
  afterEach(() => vi.useRealTimers())

  const owned = procReader([`${RUN_MARKER}=${HOME}`], ['npm', 'exec', 'quasar', 'dev'])

  it('sends SIGKILL to the group when the leader is gone but members live', async () => {
    vi.useFakeTimers()
    // The leader exited on SIGTERM; a child ignoring it keeps the group alive.
    const kill = fakeGroup({ survivesTerm: true })
    const stopping = stopOwnedGroup(7, HOME, 'quasar', { read: owned, kill })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await stopping).toBe(true)
    expect(kill).toHaveBeenCalledWith(-7, 'SIGTERM')
    expect(kill).toHaveBeenLastCalledWith(-7, 'SIGKILL')
    expect(groupAlive(7, kill)).toBe(false)
  })

  it('sends no SIGKILL when the group exits before the deadline', async () => {
    vi.useFakeTimers()
    const kill = fakeGroup({ aliveProbes: 3 })
    const stopping = stopOwnedGroup(7, HOME, 'quasar', { read: owned, kill })
    await vi.advanceTimersByTimeAsync(1_000)
    await stopping
    expect(kill.mock.calls.map(([, signal]) => signal)).not.toContain('SIGKILL')
    expect(kill).toHaveBeenCalledWith(-7, 'SIGTERM')
  })

  it('signals nothing when ownership is not proven', async () => {
    const kill = vi.fn()
    const read = procReader(['PATH=/bin'], ['npm', 'exec', 'quasar', 'dev'])
    expect(await stopOwnedGroup(7, HOME, 'quasar', { read, kill })).toBe(false)
    expect(kill).not.toHaveBeenCalled()
  })

  it('ignores a SIGKILL that finds the group already gone', async () => {
    let probes = 0
    const kill = vi.fn((target, signal) => {
      if (signal === 0) {
        probes++
        if (probes > 1) throw new Error('ESRCH')
        return true
      }
      if (signal === 'SIGKILL') throw new Error('ESRCH')
    })
    // Alive for the loop's check, gone for the final check: no SIGKILL needed.
    await escalateGroup(7, { kill, timeoutMs: 0 })
    expect(kill).not.toHaveBeenCalledWith(-7, 'SIGKILL')
    const stubborn = vi.fn((target, signal) => {
      if (signal === 'SIGKILL') throw new Error('EPERM')
      return true
    })
    await escalateGroup(7, { kill: stubborn, timeoutMs: 0 })
    expect(stubborn).toHaveBeenCalledWith(-7, 'SIGKILL')
  })

  it('probes the real process table by default', async () => {
    expect(groupAlive(2 ** 30)).toBe(false)
    await escalateGroup(2 ** 30, { timeoutMs: 0 })
    expect(await stopOwnedGroup(2 ** 30, HOME, 'quasar')).toBe(false)
  })
})

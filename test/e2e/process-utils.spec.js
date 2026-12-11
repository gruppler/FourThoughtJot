import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { appendCapped, cleanEnv, guardCleanup } from '../../e2e/fixtures/process-utils.js'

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

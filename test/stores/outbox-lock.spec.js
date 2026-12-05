import { afterEach, describe, expect, it, vi } from 'vitest'
import { ITEMS_LOCK, withOutboxLock } from 'src/stores/outbox-lock.js'

afterEach(() => {
  delete navigator.locks
})

const defer = () => {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

describe('withOutboxLock', () => {
  it('runs under navigator.locks with the flush lock by default', async () => {
    const request = vi.fn((name, fn) => fn())
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
    expect(await withOutboxLock(() => 'done')).toBe('done')
    await withOutboxLock(() => null, ITEMS_LOCK)
    expect(request.mock.calls.map(([name]) => name)).toEqual(['jot-outbox', 'jot-outbox.items'])
  })

  it('serializes callers per name without navigator.locks', async () => {
    const gate = defer()
    const order = []
    const first = withOutboxLock(async () => {
      await gate.promise
      order.push('first')
    }, 'test-a')
    const second = withOutboxLock(() => order.push('second'), 'test-a')
    const other = withOutboxLock(() => order.push('other'), 'test-b')
    await other
    expect(order).toEqual(['other'])
    gate.resolve()
    await Promise.all([first, second])
    expect(order).toEqual(['other', 'first', 'second'])
  })

  it('rejects with the caller error and releases the lock', async () => {
    await expect(withOutboxLock(() => { throw new Error('boom') }, 'test-c')).rejects.toThrow('boom')
    expect(await withOutboxLock(() => 'next', 'test-c')).toBe('next')
  })
})

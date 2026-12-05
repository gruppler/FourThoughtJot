import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerOutboxSync } from 'src/services/background-sync.js'

function stubServiceWorker (register) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ sync: { register } }) }
  })
}

afterEach(() => {
  delete navigator.serviceWorker
  delete window.SyncManager
})

describe('registerOutboxSync', () => {
  it('registers the jot-outbox tag where Background Sync is supported', async () => {
    const register = vi.fn().mockResolvedValue(undefined)
    stubServiceWorker(register)
    window.SyncManager = function SyncManager () {}
    expect(await registerOutboxSync()).toBe(true)
    expect(register).toHaveBeenCalledWith('jot-outbox')
  })

  it('swallows a failed registration', async () => {
    stubServiceWorker(vi.fn().mockRejectedValue(new Error('denied')))
    window.SyncManager = function SyncManager () {}
    expect(await registerOutboxSync()).toBe(false)
  })

  it('does nothing without a service worker', async () => {
    window.SyncManager = function SyncManager () {}
    expect('serviceWorker' in navigator).toBe(false)
    expect(await registerOutboxSync()).toBe(false)
  })

  it('does nothing without SyncManager', async () => {
    const register = vi.fn()
    stubServiceWorker(register)
    expect(await registerOutboxSync()).toBe(false)
    expect(register).not.toHaveBeenCalled()
  })
})

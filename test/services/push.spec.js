import { afterEach, describe, expect, it, vi } from 'vitest'
import { PushError, currentSubscription, disablePush, enablePush, keyBytes, pushState, pushSupported } from 'src/services/push.js'

// URL-safe base64 for the bytes 251, 255, and for 1, 2, 3.
const KEY = '-_8'
const OTHER_KEY = 'AQID'
const ENDPOINT = 'https://push.example/sub/1'

/** A subscription made with `key`'s bytes, or with none when `key` is null. */
function fakeSubscription (key = KEY, endpoint = ENDPOINT) {
  return {
    endpoint,
    options: { applicationServerKey: key === null ? null : keyBytes(key).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => true)
  }
}

/**
 * A browser with a service worker and push. `permission` is the current
 * notification permission and `answer` what asking for it resolves.
 */
function stubBrowser ({ permission = 'default', answer = 'granted', subscription = null, registered = true } = {}) {
  const browser = { subscription }
  browser.pushManager = {
    getSubscription: vi.fn(async () => browser.subscription),
    subscribe: vi.fn(async ({ applicationServerKey }) => {
      browser.subscription = {
        ...fakeSubscription(null, 'https://push.example/sub/new'),
        options: { applicationServerKey: applicationServerKey.buffer }
      }
      return browser.subscription
    })
  }
  browser.Notification = { permission, requestPermission: vi.fn(async () => answer) }
  vi.stubGlobal('PushManager', function PushManager () {})
  vi.stubGlobal('Notification', browser.Notification)
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => (registered ? { pushManager: browser.pushManager } : undefined) }
  })
  return browser
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete navigator.serviceWorker
})

describe('keyBytes', () => {
  it('decodes URL-safe base64 with or without its padding', () => {
    expect([...keyBytes(KEY)]).toEqual([251, 255])
    expect([...keyBytes('-_8=')]).toEqual([251, 255])
    expect([...keyBytes(OTHER_KEY)]).toEqual([1, 2, 3])
  })
})

describe('where push is missing', () => {
  it('says so without a service worker, PushManager or Notification', async () => {
    expect(pushSupported()).toBe(false)
    expect(await pushState(KEY)).toBe('unsupported')
    expect(await enablePush(KEY, vi.fn())).toBe('unsupported')
    expect(await currentSubscription()).toBeNull()
    const forget = vi.fn()
    expect(await disablePush(forget)).toBe('off')
    expect(forget).not.toHaveBeenCalled()

    stubBrowser()
    vi.stubGlobal('Notification', undefined)
    expect(pushSupported()).toBe(false)
  })

  it('says so when no service worker has registered yet', async () => {
    const browser = stubBrowser({ registered: false })
    expect(pushSupported()).toBe(true)
    expect(await pushState(KEY)).toBe('unsupported')
    expect(await enablePush(KEY, vi.fn())).toBe('unsupported')
    expect(browser.Notification.requestPermission).not.toHaveBeenCalled()
    expect(await currentSubscription()).toBeNull()
  })
})

describe('pushState', () => {
  it('is blocked when the user refused notifications', async () => {
    stubBrowser({ permission: 'denied', subscription: fakeSubscription() })
    expect(await pushState(KEY)).toBe('blocked')
  })

  it('is off until this browser subscribes with permission', async () => {
    stubBrowser({ permission: 'granted' })
    expect(await pushState(KEY)).toBe('off')
    stubBrowser({ permission: 'default', subscription: fakeSubscription() })
    expect(await pushState(KEY)).toBe('off')
  })

  it("is on when subscribed with the node's key", async () => {
    stubBrowser({ permission: 'granted', subscription: fakeSubscription() })
    expect(await pushState(KEY)).toBe('on')
  })

  it("is off when subscribed with another node's key", async () => {
    stubBrowser({ permission: 'granted', subscription: fakeSubscription(OTHER_KEY) })
    expect(await pushState(KEY)).toBe('off')
    // Same length, different bytes.
    stubBrowser({ permission: 'granted', subscription: fakeSubscription('AQIE') })
    expect(await pushState(OTHER_KEY)).toBe('off')
  })

  it('counts a subscription as on when either key is unknown', async () => {
    stubBrowser({ permission: 'granted', subscription: fakeSubscription(null) })
    expect(await pushState(KEY)).toBe('on')
    stubBrowser({ permission: 'granted', subscription: fakeSubscription() })
    expect(await pushState(null)).toBe('on')
  })
})

describe('enablePush', () => {
  it('is blocked when the user refuses, without subscribing', async () => {
    const browser = stubBrowser({ answer: 'denied' })
    expect(await enablePush(KEY, vi.fn())).toBe('blocked')
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled()
  })

  it('fails as dismissed when the prompt is closed', async () => {
    stubBrowser({ answer: 'default' })
    const err = await enablePush(KEY, vi.fn()).catch((e) => e)
    expect(err).toBeInstanceOf(PushError)
    expect(err).toMatchObject({ name: 'PushError', reason: 'dismissed' })
  })

  it("subscribes with the node's key and hands the subscription to save", async () => {
    const browser = stubBrowser()
    const save = vi.fn(async () => {})
    expect(await enablePush(KEY, save)).toBe('on')
    const [[options]] = browser.pushManager.subscribe.mock.calls
    expect(options.userVisibleOnly).toBe(true)
    expect([...options.applicationServerKey]).toEqual([251, 255])
    expect(save).toHaveBeenCalledWith({ endpoint: 'https://push.example/sub/new', keys: { p256dh: 'p', auth: 'a' } })
  })

  it('keeps a subscription made with the same key', async () => {
    const existing = fakeSubscription()
    const browser = stubBrowser({ subscription: existing })
    const save = vi.fn(async () => {})
    expect(await enablePush(KEY, save)).toBe('on')
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled()
    expect(existing.unsubscribe).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith(existing.toJSON())
  })

  it("replaces a subscription made with another node's key", async () => {
    const existing = fakeSubscription(OTHER_KEY)
    const browser = stubBrowser({ subscription: existing })
    expect(await enablePush(KEY, vi.fn(async () => {}))).toBe('on')
    expect(existing.unsubscribe).toHaveBeenCalled()
    expect(browser.pushManager.subscribe).toHaveBeenCalledTimes(1)
  })

  it("fails as the push service's refusal when subscribing fails", async () => {
    const browser = stubBrowser()
    browser.pushManager.subscribe = vi.fn(async () => { throw new DOMException('push service not available', 'AbortError') })
    await expect(enablePush(KEY, vi.fn())).rejects.toMatchObject({ reason: 'service', message: 'push service not available' })
    browser.pushManager.subscribe = vi.fn(async () => { throw 'no service' }) // eslint-disable-line no-throw-literal
    await expect(enablePush(KEY, vi.fn())).rejects.toMatchObject({ reason: 'service', message: 'no service' })
  })

  it('unsubscribes again when the node does not take the subscription', async () => {
    const browser = stubBrowser()
    const refused = new Error('node refused')
    await expect(enablePush(KEY, vi.fn(async () => { throw refused }))).rejects.toBe(refused)
    expect(browser.subscription.unsubscribe).toHaveBeenCalled()
  })

  it("keeps the node's refusal when unsubscribing again fails too", async () => {
    const existing = fakeSubscription()
    existing.unsubscribe = vi.fn(async () => { throw new Error('gone') })
    stubBrowser({ subscription: existing })
    const refused = new Error('node refused')
    await expect(enablePush(KEY, vi.fn(async () => { throw refused }))).rejects.toBe(refused)
    expect(existing.unsubscribe).toHaveBeenCalled()
  })
})

describe('disablePush', () => {
  it('is off already without a subscription', async () => {
    stubBrowser()
    const forget = vi.fn()
    expect(await disablePush(forget)).toBe('off')
    expect(forget).not.toHaveBeenCalled()
  })

  it('tells the node first, then unsubscribes', async () => {
    const existing = fakeSubscription()
    stubBrowser({ subscription: existing })
    const order = []
    existing.unsubscribe = vi.fn(async () => order.push('unsubscribe'))
    const forget = vi.fn(async (endpoint) => order.push(`forget ${endpoint}`))
    expect(await disablePush(forget)).toBe('off')
    expect(order).toEqual([`forget ${ENDPOINT}`, 'unsubscribe'])
  })

  it('unsubscribes even when the node cannot be told', async () => {
    const existing = fakeSubscription()
    stubBrowser({ subscription: existing })
    expect(await disablePush(vi.fn(async () => { throw new Error('offline') }))).toBe('off')
    expect(existing.unsubscribe).toHaveBeenCalled()
  })
})

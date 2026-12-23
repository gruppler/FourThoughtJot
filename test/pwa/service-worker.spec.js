import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'workbox-routing'

const precache = vi.hoisted(() => ({ manifest: null, boundTo: [] }))
const router = vi.hoisted(() => ({ current: null }))

vi.mock('workbox-core', () => ({ clientsClaim: vi.fn() }))

vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: vi.fn(),
  precacheAndRoute: vi.fn((manifest) => {
    precache.manifest = manifest
    const urls = manifest.map((entry) => new URL(entry.url, 'https://jot.test/').pathname)
    router.current.registerRoute(new Route(({ url }) => urls.includes(url.pathname), { name: 'precache', handle: vi.fn() }))
  }),
  createHandlerBoundToURL: vi.fn((url) => {
    precache.boundTo.push(url)
    return { name: 'app-shell', url, handle: vi.fn() }
  })
}))

vi.mock('workbox-strategies', () => ({
  NetworkOnly: class NetworkOnly {
    name = 'network-only'
    handle () {}
  }
}))

vi.mock('workbox-routing', async (importActual) => {
  const actual = await importActual()
  return {
    ...actual,
    registerRoute: vi.fn((route, handler) => {
      router.current.registerRoute(typeof route === 'function' ? new actual.Route(route, handler) : route)
    })
  }
})

const MANIFEST = [
  { url: 'index.html', revision: '1' },
  { url: 'assets/index-abc.js', revision: null }
]

function fakeSelf () {
  const listeners = {}
  const clients = [{ postMessage: vi.fn() }, { postMessage: vi.fn() }]
  return {
    __WB_MANIFEST: MANIFEST,
    __WB_DISABLE_DEV_LOGS: true,
    listeners,
    windows: clients,
    addEventListener: vi.fn((type, fn) => { listeners[type] = fn }),
    skipWaiting: vi.fn(),
    clients: { matchAll: vi.fn(async () => clients) }
  }
}

let sw

async function loadWorker ({ prod = true } = {}) {
  vi.stubEnv('PROD', prod ? 'true' : '')
  router.current = new Router()
  precache.boundTo = []
  sw = fakeSelf()
  vi.stubGlobal('self', sw)
  vi.resetModules()
  await import('../../src-pwa/custom-service-worker.js')
}

function handlerFor (path, mode = 'navigate') {
  const url = new URL(path, 'https://jot.test/')
  const { route } = router.current.findMatchingRoute({
    url,
    sameOrigin: true,
    request: { url: url.href, method: 'GET', mode },
    event: {}
  })
  return route?.handler.name
}

function extendable (props) {
  const waits = []
  return { ...props, waits, waitUntil: vi.fn((p) => waits.push(p)) }
}

beforeEach(() => loadWorker())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('custom service worker', () => {
  it('precaches the injected manifest and claims clients', async () => {
    const { clientsClaim } = await import('workbox-core')
    const { cleanupOutdatedCaches } = await import('workbox-precaching')
    expect(precache.manifest).toBe(MANIFEST)
    expect(clientsClaim).toHaveBeenCalled()
    expect(cleanupOutdatedCaches).toHaveBeenCalled()
    expect(sw.skipWaiting).not.toHaveBeenCalled()
    expect(handlerFor('/assets/index-abc.js', 'no-cors')).toBe('precache')
  })

  it('serves the app shell for navigations', () => {
    expect(precache.boundTo).toEqual(['/index.html'])
    expect(handlerFor('/')).toBe('app-shell')
    expect(handlerFor('/t/42?peer=p1')).toBe('app-shell')
    expect(handlerFor('/compose?text=hi')).toBe('app-shell')
  })

  it('sends /api/ to the network, never to the precache or the app shell', () => {
    expect(handlerFor('/api/fourthought/list', 'cors')).toBe('network-only')
    expect(handlerFor('/api/fourthought/list')).toBe('network-only')
    expect(handlerFor('/api/account?x=1')).toBe('network-only')
  })

  it('leaves other apps on the address to the network', () => {
    expect(handlerFor('/apps/self-health/api/account', 'cors')).toBeUndefined()
    expect(handlerFor('/apps/self-health/')).toBeUndefined()
  })

  it('leaves the node discovery document to the network', () => {
    expect(handlerFor('/.well-known/rhizome', 'cors')).toBeUndefined()
    expect(handlerFor('/.well-known/rhizome')).toBeUndefined()
  })

  it('has no app-shell route outside production builds', async () => {
    await loadWorker({ prod: false })
    expect(precache.boundTo).toEqual([])
    expect(handlerFor('/')).toBeUndefined()
    expect(handlerFor('/api/fourthought/list', 'cors')).toBe('network-only')
  })

  it('asks every window to flush the outbox on a jot-outbox sync', async () => {
    const event = extendable({ tag: 'jot-outbox' })
    sw.listeners.sync(event)
    expect(event.waitUntil).toHaveBeenCalledTimes(1)
    await Promise.all(event.waits)
    expect(sw.clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true })
    for (const client of sw.windows) {
      expect(client.postMessage).toHaveBeenCalledWith({ type: 'outbox.flush' })
    }
  })

  it('ignores other sync tags', () => {
    const event = extendable({ tag: 'something-else' })
    sw.listeners.sync(event)
    expect(event.waitUntil).not.toHaveBeenCalled()
    expect(sw.clients.matchAll).not.toHaveBeenCalled()
  })

  it('activates a waiting update when asked', () => {
    sw.listeners.message({ data: { type: 'OTHER' } })
    sw.listeners.message({ data: null })
    expect(sw.skipWaiting).not.toHaveBeenCalled()
    sw.listeners.message({ data: { type: 'SKIP_WAITING' } })
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1)
  })
})

describe('push notifications', () => {
  const SCOPE = 'https://jot.test/'

  beforeEach(() => {
    sw.registration = { scope: SCOPE, showNotification: vi.fn(async () => {}) }
    sw.location = { origin: 'https://jot.test' }
    sw.clients.openWindow = vi.fn(async () => ({}))
  })

  const pushOf = (data) => extendable({ data })
  const windowAt = (url, navigate = vi.fn(async () => ({}))) => ({ url, focus: vi.fn(async () => {}), navigate })

  it("shows a node's notification in its own words, opening its thought", async () => {
    const event = pushOf({ json: () => ({ id: 'n1', event: 'reply', sender: 'Carol', thought: 'Yes.', url: '/t/7' }) })
    sw.listeners.push(event)
    await Promise.all(event.waits)
    expect(sw.registration.showNotification).toHaveBeenCalledWith('Carol replied to your thought', expect.objectContaining({
      body: 'Yes.', tag: 'jot-n1', data: { url: 'https://jot.test/t/7' }
    }))
  })

  it('shows nothing for a push without a notification the app knows', () => {
    for (const event of [pushOf(undefined), pushOf({ json: () => null }), pushOf({ json: () => ({ event: 'other' }) })]) {
      sw.listeners.push(event)
      expect(event.waitUntil).not.toHaveBeenCalled()
    }
    expect(sw.registration.showNotification).not.toHaveBeenCalled()
  })

  it('shows nothing for a push whose data is not JSON', () => {
    const event = pushOf({ json: () => { throw new SyntaxError('Unexpected token') } })
    sw.listeners.push(event)
    expect(event.waitUntil).not.toHaveBeenCalled()
    expect(sw.registration.showNotification).not.toHaveBeenCalled()
  })

  const click = (data) => {
    const event = extendable({ notification: { data, close: vi.fn() } })
    sw.listeners.notificationclick(event)
    return event
  }

  it('focuses an open Jot window on the thought when clicked', async () => {
    const elsewhere = windowAt('https://other.test/')
    const jot = windowAt('https://jot.test/settings')
    sw.windows.splice(0, sw.windows.length, elsewhere, jot)
    const event = click({ url: 'https://jot.test/t/7' })
    expect(event.notification.close).toHaveBeenCalled()
    await Promise.all(event.waits)
    expect(sw.clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true })
    expect(jot.focus).toHaveBeenCalled()
    expect(jot.navigate).toHaveBeenCalledWith('https://jot.test/t/7')
    expect(elsewhere.focus).not.toHaveBeenCalled()
    expect(sw.clients.openWindow).not.toHaveBeenCalled()
  })

  it('opens a window on the thought when the open one cannot be moved there', async () => {
    const jot = windowAt('https://jot.test/', vi.fn(async () => { throw new TypeError('not controlled') }))
    sw.windows.splice(0, sw.windows.length, jot)
    const event = click({ url: 'https://jot.test/t/7' })
    await Promise.all(event.waits)
    expect(jot.focus).toHaveBeenCalled()
    expect(sw.clients.openWindow).toHaveBeenCalledWith('https://jot.test/t/7')
  })

  it("opens a window, at the app's start for a notification without a link, when none is open", async () => {
    sw.windows.splice(0, sw.windows.length, windowAt('https://other.test/'))
    const event = click(undefined)
    await Promise.all(event.waits)
    expect(sw.clients.openWindow).toHaveBeenCalledWith(SCOPE)
  })
})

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

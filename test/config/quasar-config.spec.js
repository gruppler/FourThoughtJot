// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import createConfig from '../../quasar.config.js'

afterEach(() => vi.unstubAllEnvs())

function fakeProxy () {
  const handlers = {}
  return { handlers, on: vi.fn((event, fn) => { handlers[event] = fn }) }
}

function rewrittenOrigin (rule) {
  const proxy = fakeProxy()
  rule.configure(proxy, rule)
  const proxyReq = { setHeader: vi.fn() }
  proxy.handlers.proxyReq(proxyReq)
  expect(proxyReq.setHeader).toHaveBeenCalledTimes(1)
  return proxyReq.setHeader.mock.calls[0]
}

describe('quasar.config.js', () => {
  it('uses the history router for the PWA and the hash router for the extension', () => {
    expect(createConfig({ modeName: 'pwa', prod: false }).build.vueRouterMode).toBe('history')
    expect(createConfig({ modeName: 'bex' }).build.vueRouterMode).toBe('hash')
  })

  it('builds the service worker from src-pwa with InjectManifest', () => {
    const { pwa } = createConfig({ modeName: 'pwa', prod: false })
    expect(pwa.workboxMode).toBe('InjectManifest')
    expect(pwa.swFilename).toBe('sw.js')
    expect(pwa.manifestFilename).toBe('manifest.json')
  })

  it('proxies /api, /ws and the node discovery document to a local node by default', () => {
    vi.stubEnv('RHIZOME_URL', '')
    const { proxy } = createConfig({ modeName: 'pwa', prod: false }).devServer
    expect(Object.keys(proxy)).toEqual(['/api', '/ws', '/.well-known/rhizome'])
    expect(Object.entries(proxy).filter(([, rule]) => rule.ws).map(([path]) => path)).toEqual(['/ws'])
    for (const rule of Object.values(proxy)) {
      expect(rule.target).toBe('http://127.0.0.1:4444')
      expect(rule.changeOrigin).toBe(true)
      expect(rewrittenOrigin(rule)).toEqual(['origin', 'http://127.0.0.1:4444'])
    }
  })

  it('proxies /apps/self-health to SELF_HEALTH_URL without the prefix, when set', () => {
    vi.stubEnv('SELF_HEALTH_URL', 'http://127.0.0.1:7777')
    const rule = createConfig({ modeName: 'pwa', prod: false }).devServer.proxy['/apps/self-health']
    expect(rule).toMatchObject({ target: 'http://127.0.0.1:7777', changeOrigin: true, ws: true })
    expect(rule.rewrite('/apps/self-health/api/account?x=1')).toBe('/api/account?x=1')
    expect(rewrittenOrigin(rule)).toEqual(['origin', 'http://127.0.0.1:7777'])
  })

  it('rejects an invalid RHIZOME_URL when the config loads', () => {
    vi.stubEnv('RHIZOME_URL', 'not a url')
    expect(() => createConfig({ modeName: 'pwa', prod: false })).toThrow(TypeError)
  })

  it('proxies to RHIZOME_URL, with Origin set to its origin', () => {
    vi.stubEnv('RHIZOME_URL', 'https://node.example:8443/some/path')
    const { proxy } = createConfig({ modeName: 'pwa', prod: false }).devServer
    expect(proxy['/api'].target).toBe('https://node.example:8443/some/path')
    expect(proxy['/api'].changeOrigin).toBe(true)
    expect(rewrittenOrigin(proxy['/api'])).toEqual(['origin', 'https://node.example:8443'])
    expect(rewrittenOrigin(proxy['/.well-known/rhizome'])).toEqual(['origin', 'https://node.example:8443'])
  })

  // Rhizome checks Origin on the chat websocket too, and an upgrade fires proxyReqWs.
  it('sets Origin on the /ws upgrade as well', () => {
    vi.stubEnv('RHIZOME_URL', 'https://node.example:8443')
    const rule = createConfig({ modeName: 'pwa', prod: false }).devServer.proxy['/ws']
    const proxy = fakeProxy()
    rule.configure(proxy, rule)
    const upgrade = { setHeader: vi.fn() }
    proxy.handlers.proxyReqWs(upgrade)
    expect(upgrade.setHeader).toHaveBeenCalledWith('origin', 'https://node.example:8443')
  })
})

describe('src-pwa/manifest.json', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../src-pwa/manifest.json', import.meta.url), 'utf-8'))

  it('describes the installed app', () => {
    expect(manifest).toMatchObject({
      name: 'FourThought Jot',
      short_name: 'Jot',
      start_url: '/',
      display: 'standalone',
      theme_color: '#121212',
      background_color: '#121212'
    })
  })

  it('is a share target for /compose', () => {
    expect(manifest.share_target).toEqual({
      action: '/compose',
      method: 'GET',
      params: { title: 'title', text: 'text', url: 'ref' }
    })
  })

  it('lists icons that exist in public/', () => {
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const icon of manifest.icons) {
      expect(() => readFileSync(new URL(`../../public/${icon.src}`, import.meta.url))).not.toThrow()
    }
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  })
})

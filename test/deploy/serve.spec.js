// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { EventEmitter, once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cacheControl, config, createServer, MIME_TYPES, running, start } from '../../deploy/serve.mjs'

const SERVE = resolve(process.cwd(), 'deploy/serve.mjs')

let dir, root, server, port

/**
 * A raw HTTP/1.1 request over a socket, so the path reaches the server
 * exactly as written and the suite's MSW interception of `http` is bypassed.
 */
function request (path, { method = 'GET', headers = {}, to = port } = {}) {
  return new Promise((resolve, reject) => {
    const lines = [`${method} ${path} HTTP/1.1`, 'Host: 127.0.0.1', 'Connection: close',
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)]
    const socket = connect(to, '127.0.0.1', () => socket.write(lines.join('\r\n') + '\r\n\r\n'))
    const chunks = []
    socket.on('data', (chunk) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const split = text.indexOf('\r\n\r\n')
      const [statusLine, ...fields] = text.slice(0, split).split('\r\n')
      resolve({
        status: Number(statusLine.split(' ')[1]),
        headers: Object.fromEntries(fields.map((field) => {
          const colon = field.indexOf(':')
          return [field.slice(0, colon).toLowerCase(), field.slice(colon + 1).trim()]
        })),
        body: text.slice(split + 4)
      })
    })
  })
}

async function listen (srv) {
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  return srv.address().port
}

const files = {
  'index.html': '<!doctype html><div id=q-app></div>',
  'sw.js': 'self.sw = 1',
  'workbox-1a2b.js': 'self.wb = 1',
  'manifest.json': '{}',
  'app.webmanifest': '{}',
  'favicon.ico': 'ico',
  'robots.txt': 'User-agent: *',
  'data.bin': 'bin',
  'assets/index-AbC123.js': 'console.log(1)',
  'assets/index-AbC123.css': 'body{}',
  'assets/font-x.woff2': 'woff2',
  'assets/font-x.woff': 'woff',
  'icons/icon.png': 'png',
  'icons/icon.svg': '<svg/>',
  'icons/photo.JPG': 'jpg',
  'data/info.json': '{"a":1}',
  'dir.d/inner.txt': 'inner'
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'jot-serve-'))
  root = join(dir, 'pwa')
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  writeFileSync(join(dir, 'secret.txt'), 'secret')
  mkdirSync(join(dir, 'empty'))
  server = createServer({ root })
  port = await listen(server)
})

afterAll(() => {
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('config', () => {
  it('defaults to loopback, port 4450 and dist/pwa in the repository', () => {
    expect(config({})).toMatchObject({ host: '127.0.0.1', port: 4450, root: resolve(process.cwd(), 'dist/pwa') })
  })

  it('reads JOT_HOST, JOT_PORT and JOT_ROOT', () => {
    expect(config({ JOT_HOST: '192.168.1.2', JOT_PORT: '8000', JOT_ROOT: '/srv/jot' }))
      .toMatchObject({ host: '192.168.1.2', port: 8000, root: '/srv/jot' })
    expect(config({ JOT_ROOT: 'build' }).root).toBe(resolve(process.cwd(), 'build'))
  })
})

describe('cacheControl', () => {
  it('revalidates the extension files, which `yarn extension` replaces in place', () => {
    expect(cacheControl('extension/extension.json')).toBe('no-cache')
    expect(cacheControl('extension/jot-firefox-1.0.0.xpi')).toBe('no-cache')
  })

  it('serves a Firefox add-on as one, so Firefox offers to install it', () => {
    expect(MIME_TYPES['.xpi']).toBe('application/x-xpinstall')
    expect(MIME_TYPES['.zip']).toBe('application/zip')
  })

  it.each(['index.html', 'sw.js', 'workbox-1a2b.js', 'manifest.json', 'icons/manifest.json', 'app.webmanifest'])(
    '%s revalidates on every load', (name) => {
      expect(cacheControl(name)).toBe('no-cache')
    })

  it('caches hashed assets for a year', () => {
    expect(cacheControl('assets/index-AbC123.js')).toBe('public, max-age=31536000, immutable')
  })

  it('caches other files for an hour', () => {
    expect(cacheControl('icons/icon.png')).toBe('public, max-age=3600')
    expect(cacheControl('assets/workbox-1a2b.js')).toBe('public, max-age=31536000, immutable')
  })
})

describe('static files', () => {
  it.each([
    ['/index.html', 'text/html; charset=utf-8'],
    ['/sw.js', 'text/javascript; charset=utf-8'],
    ['/assets/index-AbC123.css', 'text/css; charset=utf-8'],
    ['/manifest.json', 'application/json; charset=utf-8'],
    ['/app.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['/icons/icon.svg', 'image/svg+xml'],
    ['/icons/icon.png', 'image/png'],
    ['/icons/photo.JPG', 'image/jpeg'],
    ['/favicon.ico', 'image/x-icon'],
    ['/assets/font-x.woff2', 'font/woff2'],
    ['/assets/font-x.woff', 'font/woff'],
    ['/robots.txt', 'text/plain; charset=utf-8'],
    ['/data.bin', 'application/octet-stream']
  ])('serves %s as %s', async (path, type) => {
    const res = await request(path)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe(type)
    expect(res.body).toBe(files[path.slice(1)])
    expect(res.headers['content-length']).toBe(String(Buffer.byteLength(files[path.slice(1)])))
  })

  it('maps every listed extension to a type', () => {
    expect(Object.keys(MIME_TYPES)).toEqual(expect.arrayContaining(
      ['.webmanifest', '.js', '.css', '.svg', '.png', '.ico', '.json', '.woff2']))
  })

  it.each([
    ['/sw.js', 'no-cache'],
    ['/workbox-1a2b.js', 'no-cache'],
    ['/manifest.json', 'no-cache'],
    ['/assets/index-AbC123.js', 'public, max-age=31536000, immutable'],
    ['/icons/icon.png', 'public, max-age=3600']
  ])('sends %s with Cache-Control %s', async (path, value) => {
    expect((await request(path)).headers['cache-control']).toBe(value)
  })

  it('ignores the query string', async () => {
    expect((await request('/sw.js?v=2#x')).body).toBe(files['sw.js'])
  })

  it('decodes percent-encoded paths', async () => {
    expect((await request('/%73w.js')).body).toBe(files['sw.js'])
  })

  it('answers a matching If-None-Match with 304 and no body', async () => {
    const first = await request('/assets/index-AbC123.js')
    const again = await request('/assets/index-AbC123.js', { headers: { 'If-None-Match': first.headers.etag } })
    expect(first.headers.etag).toMatch(/^W\/"/)
    expect(first.headers['last-modified']).toBeTruthy()
    expect(again.status).toBe(304)
    expect(again.body).toBe('')
    expect(again.headers['cache-control']).toBe('public, max-age=31536000, immutable')
  })

  it('sends security headers with every response', async () => {
    for (const path of ['/', '/sw.js', '/missing.png', '/../x']) {
      const { headers } = await request(path)
      expect(headers['x-content-type-options']).toBe('nosniff')
      expect(headers['referrer-policy']).toBe('same-origin')
      expect(headers['content-security-policy']).toBe("frame-ancestors 'none'")
    }
  })
})

describe('app routes', () => {
  it.each(['/', '/t/123', '/compose', '/login?next=/t/1', '/icons'])(
    '%s gets index.html, uncached', async (path) => {
      const res = await request(path)
      expect(res.status).toBe(200)
      expect(res.body).toBe(files['index.html'])
      expect(res.headers['content-type']).toBe('text/html; charset=utf-8')
      expect(res.headers['cache-control']).toBe('no-cache')
    })

  it.each(['/missing.png', '/assets/index-Gone.js', '/t/1.5', '/dir.d'])('%s is 404', async (path) => {
    const res = await request(path)
    expect(res.status).toBe(404)
    expect(res.body).toBe('Not Found\n')
  })

  it.each(['/api', '/api/account', '/ws/chat/abc', '/.well-known/rhizome'])('%s is 404, never the app shell', async (path) => {
    const res = await request(path)
    expect(res.status).toBe(404)
    expect(res.body).toContain('reverse proxy did not send it there')
  })

  // A missing NPM location must not read as a 405 on login.
  it('is 404 for a POST to /api, naming the missing proxy location', async () => {
    const res = await request('/api/account/login', { method: 'POST' })
    expect(res.status).toBe(404)
    expect(res.body).toContain('reverse proxy')
  })

  it('is 404 for app routes when the build has no index.html', async () => {
    const empty = createServer({ root: join(dir, 'empty') })
    const emptyPort = await listen(empty)
    expect((await request('/', { to: emptyPort })).status).toBe(404)
    empty.close()
  })
})

describe('request validation', () => {
  it.each([
    '/../secret.txt',
    '/assets/../../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2E%2E%2Fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/sw.js%00.png',
    '/%E0%A4%A',
    'http://127.0.0.1/sw.js'
  ])('rejects %s with 400', async (path) => {
    const res = await request(path)
    expect(res.status).toBe(400)
    expect(res.body).not.toContain('secret')
  })

  it('allows dot segments that stay inside the root', async () => {
    expect((await request('/assets/../sw.js')).body).toBe(files['sw.js'])
  })

  it('answers HEAD with headers and no body', async () => {
    const res = await request('/sw.js', { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(res.headers['content-length']).toBe(String(files['sw.js'].length))
    expect(res.body).toBe('')
    const missing = await request('/missing.png', { method: 'HEAD' })
    expect(missing.status).toBe(404)
    expect(missing.body).toBe('')
  })

  it.each(['POST', 'PUT', 'DELETE', 'OPTIONS'])('answers %s with 405', async (method) => {
    const res = await request('/', { method })
    expect(res.status).toBe(405)
    expect(res.headers.allow).toBe('GET, HEAD')
  })
})

describe('start', () => {
  it('listens with the environment settings and stops on SIGTERM', async () => {
    const signals = new EventEmitter()
    const log = { log: vi.fn() }
    const { server: srv } = start({ env: { JOT_PORT: '0', JOT_ROOT: root }, signals, log })
    await once(srv, 'listening')
    expect(log.log).toHaveBeenCalledWith(`jot: serving ${root} on 127.0.0.1:${srv.address().port}`)
    expect((await request('/sw.js', { to: srv.address().port })).body).toBe(files['sw.js'])

    signals.emit('SIGTERM')
    await once(srv, 'close')
    expect(log.log).toHaveBeenCalledWith('jot: stopping')
    expect(signals.listenerCount('SIGTERM')).toBe(0)
    expect(signals.listenerCount('SIGINT')).toBe(0)
  })

  it('stops on SIGINT', async () => {
    const signals = new EventEmitter()
    const { server: srv } = start({ env: { JOT_PORT: '0', JOT_ROOT: root }, signals, log: { log () {} } })
    await once(srv, 'listening')
    signals.emit('SIGINT')
    await once(srv, 'close')
    expect(signals.listenerCount('SIGTERM')).toBe(0)
  })
})

describe('entry point', () => {
  /** Evaluates serve.mjs afresh with `argv` as Node's arguments. */
  async function importAs (argv) {
    const saved = process.argv
    process.argv = argv
    try {
      vi.resetModules()
      return await import('../../deploy/serve.mjs')
    } finally {
      process.argv = saved
    }
  }

  it('does not start when imported', () => {
    expect(running).toBeNull()
  })

  it('starts when Node runs the file', async () => {
    vi.stubEnv('JOT_PORT', '0')
    vi.stubEnv('JOT_ROOT', root)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { running: main } = await importAs([process.execPath, SERVE])
    if (!main.server.listening) await once(main.server, 'listening')
    expect((await request('/sw.js', { to: main.server.address().port })).body).toBe(files['sw.js'])
    main.stop()
    await once(main.server, 'close')
  })

  it('does not start without a script path', async () => {
    expect((await importAs([process.execPath])).running).toBeNull()
  })
})

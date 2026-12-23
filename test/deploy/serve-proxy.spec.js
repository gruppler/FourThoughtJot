// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EventEmitter, once } from 'node:events'
import http from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config, createHandler, createServer, start } from '../../deploy/serve.mjs'
import { server as msw } from '../msw/server.js'

let dir, root, upstream, upstreamUrl
const received = []

/**
 * A raw HTTP/1.1 exchange over a socket, so headers reach the server exactly
 * as written. Resolves when the server closes the connection.
 */
function request (port, path, { method = 'GET', host = 'jot.test:4450', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const lines = [`${method} ${path} HTTP/1.1`, `Host: ${host}`, 'Connection: close',
      ...(body ? [`Content-Length: ${Buffer.byteLength(body)}`] : []),
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)]
    const socket = connect(port, '127.0.0.1', () => socket.write(lines.join('\r\n') + '\r\n\r\n' + body))
    const chunks = []
    socket.on('data', (chunk) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      const split = text.indexOf('\r\n\r\n')
      const [statusLine, ...fields] = text.slice(0, split).split('\r\n')
      const headerList = fields.map((field) => {
        const colon = field.indexOf(':')
        return [field.slice(0, colon).toLowerCase(), field.slice(colon + 1).trim()]
      })
      const headers = Object.fromEntries(headerList)
      let rest = text.slice(split + 4)
      let body = rest
      if (headers['transfer-encoding'] === 'chunked') {
        body = ''
        for (let size = parseInt(rest, 16); size > 0; size = parseInt(rest, 16)) {
          const start = rest.indexOf('\r\n') + 2
          body += rest.slice(start, start + size)
          rest = rest.slice(start + size + 2)
        }
      }
      resolve({ status: Number(statusLine.split(' ')[1]), headers, headerList, body })
    })
  })
}

async function listen (srv) {
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  return srv.address().port
}

/** A Jot server in proxy mode with settings from `env`, listening on a free port. */
async function jot (env = {}) {
  const srv = createServer(config({ JOT_ROOT: root, JOT_RHIZOME: upstreamUrl, ...env }))
  const port = await listen(srv)
  return { port, close: () => srv.close() }
}

const last = () => received[received.length - 1]

beforeAll(async () => {
  // The suite's MSW interceptor would catch serve.mjs's upstream requests.
  msw.close()
  dir = mkdtempSync(join(tmpdir(), 'jot-proxy-'))
  root = join(dir, 'pwa')
  mkdirSync(root)
  writeFileSync(join(root, 'index.html'), '<!doctype html>')
  writeFileSync(join(root, 'sw.js'), 'self.sw = 1')

  // A stand-in for Rhizome: records each request and echoes it as JSON.
  upstream = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() }
      received.push(entry)
      if (req.url === '/api/broken') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.write('partial')
        setTimeout(() => res.destroy(), 10)
        return
      }
      if (req.url === '/api/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: one\n\n')
        setTimeout(() => res.end('data: two\n\n'), 20)
        return
      }
      res.writeHead(req.url.startsWith('/api/missing') ? 404 : 200, {
        'Content-Type': 'application/json',
        'Set-Cookie': ['a=1; Path=/', 'b=2; Path=/'],
        'Keep-Alive': 'timeout=5',
        'X-Rhizome': 'yes'
      })
      res.end(JSON.stringify(entry))
    })
  })
  upstream.on('upgrade', (req, socket) => {
    received.push({ method: req.method, url: req.url, headers: req.headers, upgrade: true })
    if (req.url.startsWith('/ws/denied')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: 15\r\n\r\n{"error":"no"}\n')
      return
    }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    socket.on('data', (chunk) => socket.write('echo:' + chunk))
    socket.on('end', () => socket.end())
  })
  upstreamUrl = `http://127.0.0.1:${await listen(upstream)}`
})

afterAll(() => {
  upstream.close()
  upstream.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
})

describe('config', () => {
  it('leaves the proxy off by default', () => {
    expect(config({})).toMatchObject({ rhizome: null, publicUrl: null, trustedProxies: [] })
  })

  it('reads the other apps to serve from JOT_APPS', () => {
    expect(config({}).apps).toEqual(new Map())
    expect(config({ JOT_APPS: ' self-health=http://127.0.0.1:7777 , other=https://other.lan,' }).apps).toEqual(new Map([
      ['self-health', new URL('http://127.0.0.1:7777')], ['other', new URL('https://other.lan')]
    ]))
  })

  it('reads JOT_RHIZOME, JOT_PUBLIC_URL and JOT_TRUSTED_PROXY_IPS', () => {
    expect(config({
      JOT_RHIZOME: 'http://127.0.0.1:4444/',
      JOT_PUBLIC_URL: 'https://jot.example.ts.net/',
      JOT_TRUSTED_PROXY_IPS: ' 127.0.0.1 , ::1,'
    })).toMatchObject({
      rhizome: new URL('http://127.0.0.1:4444'),
      publicUrl: { proto: 'https', host: 'jot.example.ts.net' },
      trustedProxies: ['127.0.0.1', '::1']
    })
    expect(config({ JOT_PUBLIC_URL: 'http://jot.lan:8080' }).publicUrl).toEqual({ proto: 'http', host: 'jot.lan:8080' })
  })

  it.each([
    [{ JOT_RHIZOME: 'not a url' }, /JOT_RHIZOME/],
    [{ JOT_RHIZOME: 'ftp://127.0.0.1' }, /JOT_RHIZOME/],
    [{ JOT_RHIZOME: 'http://127.0.0.1:4444/rhizome' }, /JOT_RHIZOME/],
    [{ JOT_PUBLIC_URL: 'jot.example' }, /JOT_PUBLIC_URL/],
    [{ JOT_PUBLIC_URL: 'https://jot.example/app' }, /JOT_PUBLIC_URL/],
    [{ JOT_TRUSTED_PROXY_IPS: '127.0.0.1,localhost' }, /JOT_TRUSTED_PROXY_IPS.*localhost/],
    [{ JOT_APPS: 'self-health' }, /JOT_APPS.*self-health/],
    [{ JOT_APPS: 'Self Health=http://127.0.0.1:7777' }, /JOT_APPS.*Self Health/],
    [{ JOT_APPS: 'self-health=http://127.0.0.1:7777/app' }, /JOT_APPS.*self-health/]
  ])('refuses %o', (env, message) => {
    expect(() => config(env)).toThrow(message)
  })
})

describe('forwarding to Rhizome', () => {
  let node
  beforeAll(async () => { node = await jot() })
  afterAll(() => node.close())

  it.each(['/api', '/api/account?x=1', '/.well-known/rhizome'])('forwards %s with its query', async (path) => {
    const res = await request(node.port, path)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ method: 'GET', url: path })
  })

  it('forwards the method and body, and returns the status, cookies and body', async () => {
    const res = await request(node.port, '/api/missing', {
      method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json', Origin: 'http://jot.test:4450' }
    })
    expect(res.status).toBe(404)
    expect(JSON.parse(res.body)).toMatchObject({ method: 'POST', body: '{"name":"a"}' })
    expect(last().headers).toMatchObject({ 'content-type': 'application/json', origin: 'http://jot.test:4450' })
    expect(res.headerList.filter(([name]) => name === 'set-cookie').map(([, value]) => value))
      .toEqual(['a=1; Path=/', 'b=2; Path=/'])
    expect(res.headers['x-rhizome']).toBe('yes')
    expect(res.headers['keep-alive']).toBeUndefined()
  })

  it('streams a response as Rhizome writes it', async () => {
    const res = await request(node.port, '/api/stream')
    expect(res.body).toContain('data: one')
    expect(res.body).toContain('data: two')
  })

  it('keeps Host and sets the forwarded headers from the request it received', async () => {
    await request(node.port, '/api/x', { host: 'jot.test:4450' })
    expect(last().headers).toMatchObject({
      host: 'jot.test:4450',
      'x-forwarded-proto': 'http',
      'x-forwarded-host': 'jot.test:4450',
      'x-forwarded-for': '127.0.0.1'
    })
  })

  it('replaces every forwarded header a client sends', async () => {
    await request(node.port, '/api/x', {
      headers: {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'evil.test',
        'X-Forwarded-For': '203.0.113.9',
        'X-Forwarded-Port': '443',
        Forwarded: 'for=203.0.113.9;proto=https',
        'X-Real-IP': '203.0.113.9'
      }
    })
    const headers = last().headers
    expect(headers).toMatchObject({ 'x-forwarded-proto': 'http', 'x-forwarded-host': 'jot.test:4450', 'x-forwarded-for': '127.0.0.1' })
    expect(headers.forwarded).toBeUndefined()
    expect(headers['x-real-ip']).toBeUndefined()
    expect(headers['x-forwarded-port']).toBeUndefined()
  })

  it('drops hop-by-hop headers, including those Connection names', async () => {
    const res = await new Promise((resolve, reject) => {
      const socket = connect(node.port, '127.0.0.1', () => socket.write(
        'GET /api/x HTTP/1.1\r\nHost: jot.test\r\nConnection: close, X-Secret\r\nX-Secret: 1\r\nProxy-Authorization: x\r\nTE: trailers\r\n\r\n'))
      socket.on('error', reject)
      socket.on('end', resolve)
      socket.resume()
    })
    expect(res).toBeUndefined()
    const headers = last().headers
    expect(headers['x-secret']).toBeUndefined()
    expect(headers['proxy-authorization']).toBeUndefined()
    expect(headers.te).toBeUndefined()
  })

  it('cuts the response off when Rhizome drops the connection partway', async () => {
    const res = await request(node.port, '/api/broken')
    expect(res.status).toBe(200)
    expect(res.body).toContain('partial')
  })

  it('still serves the app and refuses other methods on app routes', async () => {
    expect((await request(node.port, '/sw.js')).body).toBe('self.sw = 1')
    expect((await request(node.port, '/t/1')).body).toBe('<!doctype html>')
    expect((await request(node.port, '/', { method: 'POST' })).status).toBe(405)
  })
})

describe('the address people open', () => {
  it('takes the scheme and host from JOT_PUBLIC_URL', async () => {
    const node = await jot({ JOT_PUBLIC_URL: 'https://jot.example.ts.net' })
    await request(node.port, '/api/x', { host: '127.0.0.1:4450', headers: { 'X-Forwarded-Proto': 'http' } })
    expect(last().headers).toMatchObject({
      host: '127.0.0.1:4450', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'jot.example.ts.net'
    })
    node.close()
  })

  it('accepts the rightmost forwarded values from a trusted proxy', async () => {
    const node = await jot({ JOT_TRUSTED_PROXY_IPS: '127.0.0.1' })
    await request(node.port, '/api/x', {
      host: '127.0.0.1:4450',
      headers: {
        'X-Forwarded-Proto': 'http, https',
        'X-Forwarded-Host': 'evil.test, jot.example',
        'X-Forwarded-For': '203.0.113.9, 198.51.100.7'
      }
    })
    expect(last().headers).toMatchObject({
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'jot.example', 'x-forwarded-for': '198.51.100.7'
    })
    node.close()
  })

  it('falls back to the request for missing or unusable values from a trusted proxy', async () => {
    const node = await jot({ JOT_TRUSTED_PROXY_IPS: '127.0.0.1' })
    await request(node.port, '/api/x', { headers: { 'X-Forwarded-Proto': 'gopher', 'X-Forwarded-For': 'nobody' } })
    expect(last().headers).toMatchObject({
      'x-forwarded-proto': 'http', 'x-forwarded-host': 'jot.test:4450', 'x-forwarded-for': '127.0.0.1'
    })
    node.close()
  })

  it('lets JOT_PUBLIC_URL win over a trusted proxy, keeping its client address', async () => {
    const node = await jot({ JOT_TRUSTED_PROXY_IPS: '127.0.0.1', JOT_PUBLIC_URL: 'https://jot.example' })
    await request(node.port, '/api/x', { headers: { 'X-Forwarded-Host': 'evil.test', 'X-Forwarded-For': '198.51.100.7' } })
    expect(last().headers).toMatchObject({
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'jot.example', 'x-forwarded-for': '198.51.100.7'
    })
    node.close()
  })

  it('ignores forwarded values from an address it does not trust', async () => {
    const node = await jot({ JOT_TRUSTED_PROXY_IPS: '10.0.0.1' })
    await request(node.port, '/api/x', { headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.7' } })
    expect(last().headers).toMatchObject({ 'x-forwarded-proto': 'http', 'x-forwarded-for': '127.0.0.1' })
    node.close()
  })
})

describe('the chat websocket', () => {
  let node
  beforeAll(async () => { node = await jot({ JOT_PUBLIC_URL: 'https://jot.example' }) })
  afterAll(() => node.close())

  /** Opens an upgrade to `path`, sends `message` once switched, and resolves with all it read. */
  function upgrade (port, path, message = 'hi') {
    return new Promise((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(
        `GET ${path} HTTP/1.1\r\nHost: jot.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        'X-Forwarded-Host: evil.test\r\nSec-WebSocket-Key: abc\r\nSec-WebSocket-Version: 13\r\n\r\n'))
      let text = ''
      socket.on('data', (chunk) => {
        text += chunk
        if (text.includes('\r\n\r\n') && text.startsWith('HTTP/1.1 101') && !text.includes('echo:')) socket.write(message)
        if (text.includes('echo:') || !text.startsWith('HTTP/1.1 101')) socket.end()
      })
      socket.on('error', reject)
      socket.on('close', () => resolve(text))
    })
  }

  it('relays the upgrade and the frames both ways, with forwarded headers set', async () => {
    const text = await upgrade(node.port, '/ws/chat/abc?run=1')
    expect(text).toMatch(/^HTTP\/1\.1 101/)
    expect(text).toContain('echo:hi')
    expect(last()).toMatchObject({ upgrade: true, url: '/ws/chat/abc?run=1' })
    expect(last().headers).toMatchObject({
      upgrade: 'websocket', 'sec-websocket-key': 'abc', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'jot.example'
    })
  })

  it("relays another app's, without the app's prefix", async () => {
    const other = await jot({ JOT_APPS: `self-health=${upstreamUrl}`, JOT_PUBLIC_URL: 'https://jot.example' })
    expect(await upgrade(other.port, '/apps/self-health/ws/nurse/abc?run=1')).toContain('echo:hi')
    expect(last()).toMatchObject({ upgrade: true, url: '/ws/nurse/abc?run=1' })
    expect(last().headers).toMatchObject({ host: 'jot.example', 'x-forwarded-proto': 'https' })
    expect(await upgrade(other.port, '/apps/unlisted/ws/nurse/abc')).toMatch(/^HTTP\/1\.1 404/)
    other.close()
  })

  it("passes on Rhizome's answer when it refuses the upgrade", async () => {
    const text = await upgrade(node.port, '/ws/denied')
    expect(text).toMatch(/^HTTP\/1\.1 403 Forbidden/)
    expect(text).toContain('{"error":"no"}')
  })

  it('refuses an upgrade outside the proxied paths', async () => {
    expect(await upgrade(node.port, '/t/1')).toMatch(/^HTTP\/1\.1 404/)
  })

  it('refuses an upgrade when the proxy is off', async () => {
    const off = createServer(config({ JOT_ROOT: root }))
    const port = await listen(off)
    expect(await upgrade(port, '/ws/chat/abc')).toMatch(/^HTTP\/1\.1 404/)
    off.close()
  })
})

describe('other Rhizome apps', () => {
  let node
  beforeAll(async () => { node = await jot({ JOT_APPS: `self-health=${upstreamUrl}`, JOT_PUBLIC_URL: 'https://jot.example' }) })
  afterAll(() => node.close())

  it('forwards /apps/<name>/ to that app without the prefix, naming the public host', async () => {
    const res = await request(node.port, '/apps/self-health/api/x?y=1', {
      method: 'POST', body: '{"a":1}', headers: { Cookie: 'rhizome_session=s', 'X-Forwarded-Host': 'evil.test', 'X-Forwarded-For': '9.9.9.9' }
    })
    expect(res.status).toBe(200)
    expect(last()).toMatchObject({ method: 'POST', url: '/api/x?y=1', body: '{"a":1}' })
    expect(last().headers).toMatchObject({
      host: 'jot.example', cookie: 'rhizome_session=s',
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'jot.example', 'x-forwarded-for': '127.0.0.1'
    })
  })

  it("forwards the app's own front page", async () => {
    await request(node.port, '/apps/self-health/?tab=1')
    expect(last().url).toBe('/?tab=1')
    await request(node.port, '/apps/self-health')
    expect(last().url).toBe('/')
  })

  it.each(['/apps/other/api/x', '/apps/other/', '/apps/', '/apps', '/%61pps/self-health/api/x'])('answers 404 for %s, never the app shell', async (path) => {
    const before = received.length
    const res = await request(node.port, path)
    expect(res.status).toBe(404)
    expect(res.body).not.toContain('<!doctype html>')
    expect(received).toHaveLength(before)
  })

  it('answers 502 while the app is down, naming it', async () => {
    const closed = http.createServer()
    const port = await listen(closed)
    await new Promise((resolve) => closed.close(resolve))
    const down = await jot({ JOT_APPS: `self-health=http://127.0.0.1:${port}` })
    const res = await request(down.port, '/apps/self-health/api/x')
    expect(res).toMatchObject({ status: 502 })
    expect(res.body).toContain('self-health')
    down.close()
  })
})

describe('when Rhizome is down', () => {
  let node
  beforeAll(async () => {
    const closed = http.createServer()
    const port = await listen(closed)
    closed.close()
    node = await jot({ JOT_RHIZOME: `http://127.0.0.1:${port}` })
  })
  afterAll(() => node.close())

  it('answers 502, naming the node', async () => {
    const res = await request(node.port, '/api/account')
    expect(res.status).toBe(502)
    expect(res.body).toContain('Rhizome')
  })

  it('answers a websocket upgrade with 502', async () => {
    const text = await new Promise((resolve) => {
      const socket = connect(node.port, '127.0.0.1', () => socket.write(
        'GET /ws/chat/abc HTTP/1.1\r\nHost: jot.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'))
      let out = ''
      socket.on('data', (chunk) => { out += chunk })
      socket.on('close', () => resolve(out))
    })
    expect(text).toMatch(/^HTTP\/1\.1 502/)
  })
})

describe('a Rhizome that answers byte by byte', () => {
  // A stand-in that speaks raw HTTP, so it can send what a Node server would not.
  const seen = []
  let raw, rawUrl, node

  /** Sends `text` on a fresh connection to `port` and resolves with all it read once the connection closes. */
  function exchange (port, text, { reset = false } = {}) {
    return new Promise((resolve) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(text))
      let out = ''
      socket.on('data', (chunk) => {
        out += chunk
        if (reset && out.includes('\r\n\r\n')) socket.resetAndDestroy()
      })
      socket.on('error', () => {})
      socket.on('close', () => resolve(out))
    })
  }

  beforeAll(async () => {
    raw = createNetServer((socket) => {
      let text = ''
      const entry = { closed: false }
      socket.on('close', () => { entry.closed = true })
      socket.on('error', () => {})
      socket.on('data', (chunk) => {
        text += chunk
        const split = text.indexOf('\r\n\r\n')
        if (split < 0) return
        if (!entry.head) {
          entry.head = text.slice(0, split)
          entry.url = entry.head.split(' ')[1]
          seen.push(entry)
        }
        entry.rest = text.slice(split + 4)
        respond(socket, entry)
      })
    })
    rawUrl = `http://127.0.0.1:${await listen(raw)}`
    node = await jot({ JOT_RHIZOME: rawUrl })
  })
  afterAll(() => {
    node.close()
    raw.close()
  })

  function respond (socket, entry) {
    if (entry.answered) {
      if (entry.url === '/ws/early') socket.end('upstream got:' + entry.rest)
      return
    }
    entry.answered = true
    if (entry.url === '/api/garbled') {
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n')
      setTimeout(() => socket.write('not a chunk size\r\n\r\n'), 20)
    } else if (entry.url === '/ws/early') {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nhello from upstream;')
      if (entry.rest) socket.end('upstream got:' + entry.rest)
    } else if (entry.url === '/ws/reset') {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
      setTimeout(() => socket.resetAndDestroy(), 20)
    } else if (entry.url === '/ws/hang') {
      // Never answers: the client gives up first.
    } else {
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')
    }
  }

  const lastSeen = () => seen[seen.length - 1]

  it('cuts the response off when Rhizome garbles its body after the headers', async () => {
    const res = await request(node.port, '/api/garbled')
    expect(res.status).toBe(200)
    expect(res.body).toContain('first')
    expect(res.body).not.toContain('Bad Gateway')
    expect((await request(node.port, '/api/after')).body).toBe('ok')
  })

  it('tells Rhizome no host when the request named none', async () => {
    const res = await exchange(node.port, 'GET /api/hostless HTTP/1.0\r\n\r\n')
    expect(res).toMatch(/^HTTP\/1\.1 200/)
    const head = lastSeen().head.toLowerCase()
    expect(head).toContain('x-forwarded-for: 127.0.0.1')
    expect(head).toContain('x-forwarded-proto: http')
    expect(head).not.toContain('x-forwarded-host')
    expect(head).not.toMatch(/\r\nhost:/)
  })

  it('passes on bytes either side sent along with the upgrade', async () => {
    const text = await exchange(node.port,
      'GET /ws/early HTTP/1.1\r\nHost: jot.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\nearly bytes')
    expect(text).toMatch(/^HTTP\/1\.1 101/)
    expect(text).toContain('hello from upstream;')
    expect(text).toContain('upstream got:early bytes')
  })

  it('closes the client when Rhizome resets the websocket', async () => {
    const text = await exchange(node.port,
      'GET /ws/reset HTTP/1.1\r\nHost: jot.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    expect(text).toMatch(/^HTTP\/1\.1 101/)
  })

  it('cancels the upgrade at Rhizome when the client resets its connection', async () => {
    const socket = connect(node.port, '127.0.0.1', () => socket.write(
      'GET /ws/hang HTTP/1.1\r\nHost: jot.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'))
    socket.on('error', () => {})
    await vi.waitFor(() => expect(lastSeen()?.url).toBe('/ws/hang'))
    const waiting = lastSeen()
    socket.resetAndDestroy()
    await vi.waitFor(() => expect(waiting.closed).toBe(true))
  })
})

describe('more of what reaches Rhizome', () => {
  it('reads an IPv4 client address a proxy wrote in IPv6 form', async () => {
    const node = await jot({ JOT_TRUSTED_PROXY_IPS: '127.0.0.1' })
    await request(node.port, '/api/x', { headers: { 'X-Forwarded-For': '::FFFF:198.51.100.7' } })
    expect(last().headers['x-forwarded-for']).toBe('198.51.100.7')
    await request(node.port, '/api/x', { headers: { 'X-Forwarded-For': '::ffff:not-an-address' } })
    expect(last().headers['x-forwarded-for']).toBe('127.0.0.1')
    node.close()
  })

  it('takes the rightmost value of a forwarded header given as a list', async () => {
    const handle = createHandler(config({ JOT_ROOT: root, JOT_RHIZOME: upstreamUrl, JOT_TRUSTED_PROXY_IPS: '127.0.0.1' }))
    const srv = http.createServer((req, res) => {
      req.headers['x-forwarded-host'] = ['evil.test', 'jot.example']
      handle(req, res)
    })
    const port = await listen(srv)
    await request(port, '/api/x')
    expect(last().headers['x-forwarded-host']).toBe('jot.example')
    srv.close()
  })

  it("answers 502 when Rhizome's HTTPS address on its default port is not answering", async () => {
    const node = await jot({ JOT_RHIZOME: 'https://127.0.0.1' })
    const res = await request(node.port, '/api/account')
    expect(res.status).toBe(502)
    expect(res.body).toContain('Rhizome')
    node.close()
  })

  it('refuses an upgrade on a server made without proxy settings', async () => {
    const srv = createServer({ root })
    const port = await listen(srv)
    const text = await new Promise((resolve) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(
        'GET /ws/chat/abc HTTP/1.1\r\nHost: jot.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'))
      let out = ''
      socket.on('data', (chunk) => { out += chunk })
      socket.on('close', () => resolve(out))
    })
    expect(text).toMatch(/^HTTP\/1\.1 404/)
    srv.close()
  })

  it("names Rhizome's address when it starts in proxy mode", async () => {
    const signals = new EventEmitter()
    const log = { log: vi.fn() }
    const { server: srv, stop } = start({ env: { JOT_PORT: '0', JOT_ROOT: root, JOT_RHIZOME: upstreamUrl }, signals, log })
    await once(srv, 'listening')
    await vi.waitFor(() => expect(log.log).toHaveBeenCalledWith(expect.stringContaining(`forwarding Rhizome's paths to ${upstreamUrl}`)))
    stop()
  })
})


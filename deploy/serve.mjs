// Serves the Jot PWA build, with no dependencies beyond Node, and can
// forward the node's API to Rhizome so one port serves everything.
//
//   JOT_HOST     address to listen on (default: 127.0.0.1)
//   JOT_PORT     port to listen on (default: 4450)
//   JOT_ROOT     the `yarn build:pwa` output, absolute or relative to the
//                repository (default: dist/pwa)
//   JOT_RHIZOME  Rhizome's URL, for example http://127.0.0.1:4444. When set,
//                /api, /ws/* (websockets included) and /.well-known/* go
//                there. Unset, those paths get a 404, never the app shell, so
//                a missing rule in a reverse proxy in front shows up as an
//                error.
//   JOT_APPS     other Rhizome apps to serve under /apps/<name>/, as
//                comma-separated name=url, for example
//                self-health=http://127.0.0.1:7777. The prefix is removed
//                before the app gets the request. Any other /apps/ path gets
//                a 404.
//   JOT_PUBLIC_URL         the address people open, for example
//                          https://jot.example.ts.net. It fixes the scheme
//                          and host Rhizome is told.
//   JOT_TRUSTED_PROXY_IPS  comma-separated addresses of a proxy or tunnel in
//                          front of this server, whose X-Forwarded-Proto,
//                          -Host and -For values are accepted (the rightmost
//                          of each).
//   JOT_NODE     Rhizome's URL where a proxy in front sends it its own paths
//                and JOT_RHIZOME is unset. Used only to ask who is an
//                administrator, for updates.
//   JOT_UPDATES  "off" stops looking for new releases every 6 hours; an
//                administrator can still check (default: notify)
//
//   JOT_DATA     set by the Docker image: the volume that holds updates
//                (docker.mjs)
//   JOT_REPOSITORY  the Git repository Docker updates come from (default:
//                Jot's own)
//
// An administrator of the node can update this copy of Jot from Admin → Node
// (update.mjs), through /jot/update/*.
//
//   node deploy/serve.mjs
//
// Rhizome compares a write's Origin with the scheme and host it is told, so
// behind a tunnel that terminates HTTPS it must hear "https". This server
// replaces every forwarded header a client sends and sets its own, so start
// Rhizome with RHIZOME_TRUSTED_PROXY_IPS naming the address this server
// connects from (127.0.0.1 on one host). The headers also keep a remote
// visitor, relayed over loopback, from looking like a local operator.

import { open } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import path from 'node:path'
import { pipeline } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RESTART_EXIT_CODE, createUpdater } from './update.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  // Firefox offers to install a signed add-on only when it is served as one.
  '.xpi': 'application/x-xpinstall',
  '.zip': 'application/zip',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
}

const IMMUTABLE = 'public, max-age=31536000, immutable'

// The app loads only same-origin scripts and styles and is never framed. A
// policy that restricts scripts or styles is left out: Quasar and vue-i18n
// have not been audited against one, and a wrong policy blanks the app.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "frame-ancestors 'none'"
}

/** An http(s) URL with no path from the setting `name`, or null when unset. */
function originSetting (name, value, example) {
  if (!value) return null
  let url = null
  try {
    url = new URL(value)
  } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search) {
    throw new Error(`${name} must be an http or https URL with no path, like ${example}: ${value}`)
  }
  return url
}

/** The apps of JOT_APPS, as a map from each name to its URL. */
function appSettings (value = '') {
  return new Map(value.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const [, name, url] = /^([a-z0-9-]+)=(.+)$/.exec(entry) ?? []
    if (!name) throw new Error(`JOT_APPS must list name=url, like self-health=http://127.0.0.1:7777: ${entry}`)
    return [name, originSetting(`JOT_APPS ${name}`, url, 'http://127.0.0.1:7777')]
  }))
}

/** The scheme and host people open, from JOT_PUBLIC_URL, or null. */
function publicAddress (value) {
  const url = originSetting('JOT_PUBLIC_URL', value, 'https://jot.example')
  return url && { proto: url.protocol.slice(0, -1), host: url.host }
}

function proxyAddresses (value = '') {
  const addresses = value.split(',').map((entry) => entry.trim()).filter(Boolean)
  const invalid = addresses.filter((address) => !isIP(address))
  if (invalid.length) throw new Error(`JOT_TRUSTED_PROXY_IPS must list IP addresses: ${invalid.join(', ')}`)
  return addresses.map(plainAddress)
}

/** Server settings from the environment. */
export function config (env = process.env) {
  return {
    host: env.JOT_HOST || '127.0.0.1',
    port: Number(env.JOT_PORT || 4450),
    root: path.resolve(REPO, env.JOT_ROOT || 'dist/pwa'),
    rhizome: originSetting('JOT_RHIZOME', env.JOT_RHIZOME, 'http://127.0.0.1:4444'),
    apps: appSettings(env.JOT_APPS),
    publicUrl: publicAddress(env.JOT_PUBLIC_URL),
    trustedProxies: proxyAddresses(env.JOT_TRUSTED_PROXY_IPS),
    node: originSetting('JOT_NODE', env.JOT_NODE, 'http://127.0.0.1:4444'),
    updates: env.JOT_UPDATES !== 'off'
  }
}

/**
 * `Cache-Control` for a path relative to the root, with `/` separators.
 * Files that name the current release must revalidate on every load; Vite
 * puts a content hash in every file name under `assets/`.
 */
export function cacheControl (relative) {
  const name = path.posix.basename(relative)
  if (relative === 'index.html' || relative === 'sw.js' || /^workbox-[^/]+\.js$/.test(relative) ||
      name === 'manifest.json' || name.endsWith('.webmanifest')) {
    return 'no-cache'
  }
  // `yarn extension` replaces these in place, outside any release.
  if (relative.startsWith('extension/')) return 'no-cache'
  if (relative.startsWith('assets/')) return IMMUTABLE
  return 'public, max-age=3600'
}

/** The decoded path of an origin-form request target, or null if it is unusable. */
function requestPath (url) {
  if (!url.startsWith('/')) return null
  let decoded
  try {
    decoded = decodeURIComponent(url.split(/[?#]/, 1)[0])
  } catch {
    return null
  }
  return decoded.includes('\0') ? null : decoded
}

function isRhizomePath (pathname) {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/ws/') || pathname.startsWith('/.well-known/')
}

const isAppPath = (pathname) => pathname === '/apps' || pathname.startsWith('/apps/')

/**
 * Where a request goes that is not for Jot itself: `{ url, path, name, app }`,
 * the server, the path it gets, what to call it, and whether it is one of
 * `apps`. Null when that server is not set, undefined when the request is
 * Jot's own.
 */
function upstreamFor (req, pathname, { rhizome, apps }) {
  if (isRhizomePath(pathname)) return rhizome && { url: rhizome, path: req.url, name: 'Rhizome', app: false }
  if (!isAppPath(pathname)) return undefined
  const [, name, rest] = /^\/apps\/([a-z0-9-]+)(?=[/?]|$)(.*)$/.exec(req.url) ?? []
  const url = apps.get(name)
  return url ? { url, path: rest.startsWith('/') ? rest : '/' + rest, name, app: true } : null
}

function sendText (req, res, status, message, headers = {}) {
  const body = message + '\n'
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers
  })
  res.end(req.method === 'HEAD' ? undefined : body)
}

/** Sends `file` if it is a regular file; resolves false otherwise. */
async function sendFile (req, res, root, file) {
  let handle
  try {
    handle = await open(file, 'r')
  } catch {
    return false
  }
  const info = await handle.stat()
  if (!info.isFile()) {
    await handle.close()
    return false
  }
  const relative = path.relative(root, file).split(path.sep).join('/')
  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': cacheControl(relative),
    ETag: etag,
    'Last-Modified': info.mtime.toUTCString()
  }
  if (req.headers['if-none-match'] === etag) {
    await handle.close()
    res.writeHead(304, headers)
    res.end()
    return true
  }
  res.writeHead(200, { ...headers, 'Content-Length': info.size })
  if (req.method === 'HEAD') {
    await handle.close()
    res.end()
    return true
  }
  // pipeline destroys the response if the read fails.
  pipeline(handle.createReadStream(), res, () => {})
  return true
}

const RHIZOME_MISSING = 'Not Found: Rhizome serves this path, and the reverse proxy did not send it there'
const APP_MISSING = 'Not Found: no such app is served here (JOT_APPS)'
const down = (name) => `Bad Gateway: ${name} is not answering`

/** An IPv4 address an IPv6 socket reports as ::ffff:a.b.c.d, written plainly. */
function plainAddress (address = '') {
  return address.toLowerCase().startsWith('::ffff:') && isIP(address.slice(7)) === 4 ? address.slice(7) : address
}

/** The rightmost entry of a comma-separated forwarded header. */
function rightmost (value) {
  if (Array.isArray(value)) value = value.join(',')
  return value ? value.split(',').pop().trim() : ''
}

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'transfer-encoding', 'upgrade']

/** `headers` without hop-by-hop fields and those its Connection header names. */
function endToEnd (headers) {
  const named = String(headers.connection || '').split(',').map((name) => name.trim().toLowerCase())
  const drop = new Set([...HOP_BY_HOP, ...named])
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !drop.has(name)))
}

/** Headers for Rhizome: the client's, with the forwarded ones replaced by ours. */
function upstreamHeaders (req, { publicUrl, trustedProxies }) {
  const peer = plainAddress(req.socket.remoteAddress)
  const trusted = trustedProxies.includes(peer)
  const headers = Object.fromEntries(Object.entries(endToEnd(req.headers)).filter(([name]) =>
    !name.startsWith('x-forwarded-') && name !== 'forwarded' && name !== 'x-real-ip'))

  let proto = 'http'
  let host = req.headers.host
  let client = peer
  if (trusted) {
    const forwardedProto = rightmost(req.headers['x-forwarded-proto']).toLowerCase()
    if (forwardedProto === 'http' || forwardedProto === 'https') proto = forwardedProto
    host = rightmost(req.headers['x-forwarded-host']) || host
    const forwardedFor = plainAddress(rightmost(req.headers['x-forwarded-for']))
    if (isIP(forwardedFor)) client = forwardedFor
  }
  if (publicUrl) ({ proto, host } = publicUrl)

  headers['x-forwarded-proto'] = proto
  if (host) headers['x-forwarded-host'] = host
  headers['x-forwarded-for'] = client
  return headers
}

/**
 * Headers for `target` (`upstreamFor`). Another app may read only `Host` for
 * the address people open, so it gets that one; Rhizome reads the forwarded.
 */
function targetHeaders (req, target, options) {
  const headers = upstreamHeaders(req, options)
  if (target.app && headers['x-forwarded-host']) headers.host = headers['x-forwarded-host']
  return headers
}

/** Starts a request to the server at `url` for `req`, with `path` and `headers`. */
function upstreamRequest (req, url, headers, path = req.url) {
  const client = url.protocol === 'https:' ? https : http
  return client.request({
    protocol: url.protocol,
    hostname: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port || undefined,
    method: req.method,
    path,
    headers,
    setHost: false
  })
}

/** Forwards `req` to `target` and relays its response as it arrives. */
function forward (req, res, target, options) {
  const outgoing = upstreamRequest(req, target.url, targetHeaders(req, target, options), target.path)
  outgoing.on('response', (incoming) => {
    res.writeHead(incoming.statusCode, incoming.statusMessage, endToEnd(incoming.headers))
    pipeline(incoming, res, () => {})
  })
  // A failure after the headers reaches `incoming`, and pipeline ends `res`.
  outgoing.on('error', () => { if (!res.headersSent) sendText(req, res, 502, down(target.name)) })
  // The client going away cancels the request.
  res.on('close', () => { if (!res.writableFinished) outgoing.destroy() })
  pipeline(req, outgoing, () => {})
}

const UPDATE_PATH = '/jot/update/'

function sendJson (res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

/** Whose session `req` carries, as Rhizome tells it: `/api/account`, or null without one. */
function accountOf (req, node, options) {
  return new Promise((resolve, reject) => {
    const { cookie, 'x-forwarded-proto': proto, 'x-forwarded-host': host, 'x-forwarded-for': client } = upstreamHeaders(req, options)
    const headers = { accept: 'application/json', host: req.headers.host ?? node.host, 'x-forwarded-proto': proto, 'x-forwarded-for': client }
    if (host) headers['x-forwarded-host'] = host
    if (cookie) headers.cookie = cookie
    const outgoing = upstreamRequest({ method: 'GET', url: '/api/account' }, node, headers)
    outgoing.setTimeout(10000, () => outgoing.destroy(new Error('timeout')))
    outgoing.on('error', reject)
    outgoing.on('response', async (incoming) => {
      try {
        let text = ''
        for await (const chunk of incoming) text += chunk
        resolve(incoming.statusCode === 200 ? JSON.parse(text) : null)
      } catch (error) {
        reject(error)
      }
    })
    outgoing.end()
  })
}

/** A small JSON body, or null. */
async function readBody (req) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 4096) return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** `/jot/update/status`, `check` and `apply`, for the node's administrators only. */
async function handleUpdate (req, res, action, updater, options) {
  const method = { status: 'GET', check: 'POST', apply: 'POST' }[action]
  if (!method) return sendJson(res, 404, { error: 'not found' })
  if (req.method !== method) return sendJson(res, 405, { error: 'method not allowed' })
  let account
  try {
    account = await accountOf(req, options.node ?? options.rhizome, options)
  } catch {
    return sendJson(res, 502, { error: 'Rhizome is not answering' })
  }
  if (account?.authority !== 'admin') return sendJson(res, 403, { error: 'administrator access required' })
  // As Rhizome asks of its own writes: another site can send the cookie, not the token.
  if (method === 'POST' && (!account.csrf_token || req.headers['x-rhizome-csrf'] !== account.csrf_token)) {
    return sendJson(res, 403, { error: 'invalid CSRF token' })
  }
  if (action === 'check') await updater.check()
  if (action === 'apply') {
    const { target } = await readBody(req) ?? {}
    const { started, error } = await updater.apply(target)
    if (!started) return sendJson(res, 409, { error, status: await updater.status() })
    return sendJson(res, 202, { status: 'updating', target })
  }
  return sendJson(res, 200, await updater.status())
}

/** A raw HTTP response on a socket whose request was an upgrade. */
function refuseUpgrade (socket, status, message) {
  const body = message + '\n'
  socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nContent-Type: text/plain; charset=utf-8\r\n` +
    `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
}

/** Relays a websocket upgrade on a path of Rhizome's or an app's, then the bytes both ways. */
function forwardUpgrade (req, socket, head, options) {
  const pathname = requestPath(req.url)
  const target = pathname === null ? null : upstreamFor(req, pathname, options)
  if (!target) return refuseUpgrade(socket, 404, 'Not Found')
  const headers = targetHeaders(req, target, options)
  headers.connection = 'Upgrade'
  headers.upgrade = req.headers.upgrade
  const outgoing = upstreamRequest(req, target.url, headers, target.path)
  socket.on('error', () => outgoing.destroy())
  outgoing.on('upgrade', (incoming, upstream, upstreamHead) => {
    const lines = [`HTTP/1.1 ${incoming.statusCode} ${incoming.statusMessage}`]
    for (let i = 0; i < incoming.rawHeaders.length; i += 2) lines.push(`${incoming.rawHeaders[i]}: ${incoming.rawHeaders[i + 1]}`)
    socket.write(lines.join('\r\n') + '\r\n\r\n')
    if (upstreamHead.length) socket.write(upstreamHead)
    if (head.length) upstream.write(head)
    upstream.on('error', () => socket.destroy())
    socket.on('close', () => upstream.destroy())
    upstream.on('close', () => socket.destroy())
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  // The server answered without switching protocols: pass its answer on.
  outgoing.on('response', (incoming) => {
    const lines = [`HTTP/1.1 ${incoming.statusCode} ${incoming.statusMessage}`]
    const kept = endToEnd(incoming.headers)
    for (const [name, value] of Object.entries(kept)) {
      for (const entry of [].concat(value)) lines.push(`${name}: ${entry}`)
    }
    lines.push('Connection: close')
    socket.write(lines.join('\r\n') + '\r\n\r\n')
    incoming.pipe(socket)
  })
  outgoing.on('error', () => refuseUpgrade(socket, 502, down(target.name)))
  outgoing.end()
}

/**
 * A request listener serving `root`, with the app shell for unknown app
 * routes, forwarding Rhizome's paths when `rhizome` is set, and those under
 * `/apps/<name>/` to that one of `apps`. With an
 * `updater` and a node to ask who is an administrator, it answers
 * `/jot/update/*`.
 */
export function createHandler ({ root, rhizome = null, apps = new Map(), publicUrl = null, trustedProxies = [], node = null, updater = null }) {
  const base = path.resolve(root)
  const options = { rhizome, apps, publicUrl, trustedProxies, node }
  return async function handle (req, res) {
    const pathname = requestPath(req.url)
    if (pathname === null) return sendText(req, res, 400, 'Bad Request')
    // Checked before the method, so a login POST that reached this server
    // reports the missing proxy location rather than a 405.
    const target = upstreamFor(req, pathname, options)
    if (target) return forward(req, res, target, options)
    if (target === null) return sendText(req, res, 404, isAppPath(pathname) ? APP_MISSING : RHIZOME_MISSING)
    if (pathname.startsWith(UPDATE_PATH)) {
      if (!updater || !(node ?? rhizome)) return sendJson(res, 404, { error: 'not found' })
      try {
        return await handleUpdate(req, res, pathname.slice(UPDATE_PATH.length), updater, options)
      } catch (error) {
        return sendJson(res, 500, { error: error.message })
      }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(req, res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' })
    }
    const file = path.resolve(base, '.' + pathname)
    if (file !== base && !file.startsWith(base + path.sep)) return sendText(req, res, 400, 'Bad Request')
    if (await sendFile(req, res, base, file)) return
    // App routes have no extension; a missing file with one is a real 404.
    if (path.posix.extname(pathname) === '' && await sendFile(req, res, base, path.join(base, 'index.html'))) return
    sendText(req, res, 404, 'Not Found')
  }
}

export function createServer (options) {
  const server = http.createServer(createHandler(options))
  server.on('upgrade', (req, socket, head) => forwardUpgrade(req, socket, head, {
    rhizome: options.rhizome ?? null, apps: options.apps ?? new Map(), publicUrl: options.publicUrl ?? null, trustedProxies: options.trustedProxies ?? []
  }))
  return server
}

/** Exits to be started again on the new version, after a moment for the page to read how it went. */
export const exitForNew = () => setTimeout(() => process.exit(RESTART_EXIT_CODE), 5000)

/**
 * Listens with settings from `env` and stops on SIGTERM or SIGINT: the
 * server stops accepting connections, closes idle keep-alive ones, and lets
 * requests in flight finish. `watch` looks for new releases in the background.
 */
export function start ({ env = process.env, signals = process, log = console, watch = false } = {}) {
  const settings = config(env)
  // Only the process systemd or docker.mjs itself started is started again by
  // it; the variables are inherited, so they must name this one or its parent.
  const supervised = env.SYSTEMD_EXEC_PID === String(process.pid) || env.JOT_LAUNCHER === String(process.ppid)
  const updater = createUpdater({
    repo: REPO,
    root: settings.root,
    data: env.JOT_DATA || null,
    env,
    log,
    restart: supervised ? exitForNew : null
  })
  settings.updater = updater
  const { host, port, root, rhizome, apps } = settings
  const server = createServer(settings)
  const stop = () => {
    signals.off('SIGTERM', stop)
    signals.off('SIGINT', stop)
    updater.stop()
    log.log('jot: stopping')
    server.close()
    server.closeIdleConnections()
  }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
  if (watch && settings.updates && (settings.node ?? rhizome)) updater.watch()
  server.listen(port, host, () => {
    const address = server.address()
    log.log(`jot: serving ${root} on ${address.address}:${address.port}` +
      (rhizome ? `, forwarding Rhizome's paths to ${rhizome.origin}` : '') +
      [...apps].map(([name, url]) => `, /apps/${name}/ to ${url.origin}`).join(''))
  })
  return { server, stop }
}

const invoked = Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

/** The running server when this file is Node's entry point, otherwise null. */
export const running = invoked ? start({ watch: true }) : null

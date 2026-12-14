// Serves the Jot PWA build as static files, with no dependencies beyond Node.
//
//   JOT_HOST  address to listen on (default: 127.0.0.1)
//   JOT_PORT  port to listen on (default: 4450)
//   JOT_ROOT  the `yarn build:pwa` output, absolute or relative to the
//             repository (default: dist/pwa)
//
//   node deploy/serve.mjs
//
// This server never proxies /api, /ws or /.well-known/rhizome; the reverse proxy in
// front of it sends those straight to Rhizome. Rhizome's gunicorn honours
// X-Forwarded-Proto only from the proxy's network (--forwarded-allow-ips), so
// a hop through this server would arrive from the wrong address: Rhizome
// would see plain http, refuse every write's Origin, and drop the session
// cookie's Secure flag. Requests for those paths get a 404 here, never the
// app shell, so a missing proxy rule shows up as an error.

import { open } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { pipeline } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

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

/** Server settings from the environment. */
export function config (env = process.env) {
  return {
    host: env.JOT_HOST || '127.0.0.1',
    port: Number(env.JOT_PORT || 4450),
    root: path.resolve(REPO, env.JOT_ROOT || 'dist/pwa')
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

/** A request listener serving `root`, with the app shell for unknown app routes. */
export function createHandler ({ root }) {
  const base = path.resolve(root)
  return async function handle (req, res) {
    const pathname = requestPath(req.url)
    if (pathname === null) return sendText(req, res, 400, 'Bad Request')
    // Checked before the method, so a login POST that reached this server
    // reports the missing proxy location rather than a 405.
    if (isRhizomePath(pathname)) return sendText(req, res, 404, RHIZOME_MISSING)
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

export function createServer ({ root }) {
  return http.createServer(createHandler({ root }))
}

/**
 * Listens with settings from `env` and stops on SIGTERM or SIGINT: the
 * server stops accepting connections, closes idle keep-alive ones, and lets
 * requests in flight finish.
 */
export function start ({ env = process.env, signals = process, log = console } = {}) {
  const { host, port, root } = config(env)
  const server = createServer({ root })
  const stop = () => {
    signals.off('SIGTERM', stop)
    signals.off('SIGINT', stop)
    log.log('jot: stopping')
    server.close()
    server.closeIdleConnections()
  }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
  server.listen(port, host, () => {
    const address = server.address()
    log.log(`jot: serving ${root} on ${address.address}:${address.port}`)
  })
  return { server, stop }
}

const invoked = Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

/** The running server when this file is Node's entry point, otherwise null. */
export const running = invoked ? start() : null

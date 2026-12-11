// Shared by the Playwright Chromium spec (transpiled to CommonJS) and the
// plain Node Firefox smoke script (an ES module), so nothing here may use
// `__dirname` or `import.meta`.
import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeHostPattern } from '../../src/services/rhizome/node-permission.js'

export const COPY_PREFIX = 'jot-e2e-bex-'

/** The files a built extension's manifest names as pages, without any `#fragment`. */
export function manifestPages (manifest) {
  return [manifest.action?.default_popup, manifest.options_ui?.page]
    .filter(Boolean)
    .map((page) => page.split('#')[0])
}

/** Rejects unless every page the manifest in `buildDir` names exists in `buildDir`. */
export async function assertBuildPages (buildDir) {
  const manifest = JSON.parse(await readFile(join(buildDir, 'manifest.json'), 'utf8'))
  const pages = manifestPages(manifest)
  if (pages.length !== 2) throw new Error(`${buildDir}/manifest.json names no popup or options page`)
  for (const page of pages) {
    try {
      if (!(await stat(join(buildDir, page))).isFile()) throw new Error('not a file')
    } catch {
      throw new Error(`${buildDir}/manifest.json names ${page}, which the build does not contain`)
    }
  }
}

/**
 * Copies the extension build in `buildDir` to a new `jot-e2e-bex-*` folder in
 * the system temp dir and adds the node's host pattern (the one the extension
 * requests, `nodeHostPattern`, for the build's browser: a Firefox build has
 * a gecko id), plus one for each of `extraOrigins`, to the
 * copy's `host_permissions`, so host access is held from install without a
 * permission prompt. `edit` may change the manifest further before it is
 * written. Resolves the copy's path.
 *
 * @param {string} buildDir
 * @param {string} nodeUrl an origin without a trailing slash
 * @param {{ extraOrigins?: string[], edit?: (manifest: object) => void }} [options]
 */
export async function testCopy (buildDir, nodeUrl, { extraOrigins = [], edit } = {}) {
  await assertBuildPages(buildDir)
  const dir = await mkdtemp(join(tmpdir(), COPY_PREFIX))
  try {
    await cp(buildDir, dir, { recursive: true, filter: (src) => !src.endsWith('.zip') })
    const file = join(dir, 'manifest.json')
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    // The extension URL scheme is all `nodeHostPattern` reads from the API.
    const scheme = manifest.browser_specific_settings?.gecko ? 'moz-extension:' : 'chrome-extension:'
    const api = { runtime: { getURL: () => `${scheme}//test/` } }
    const origins = [nodeUrl, ...extraOrigins].map((origin) => nodeHostPattern(origin, api))
    manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), ...origins])]
    edit?.(manifest)
    await writeFile(file, JSON.stringify(manifest, null, 2))
    return dir
  } catch (err) {
    await rm(dir, { recursive: true, force: true })
    throw err
  }
}

/**
 * An HTTP server on 127.0.0.1 at a free port that answers every request with
 * `handler(req, body)` (`{ status?, type?, body }`). Resolves `{ url, close }`.
 */
export function serve (handler) {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const out = handler(req, body) ?? {}
      res.writeHead(out.status ?? 200, {
        'content-type': out.type ?? 'text/plain; charset=utf-8',
        'access-control-allow-origin': '*'
      })
      res.end(out.body ?? '')
    })
  })
  return new Promise((done, fail) => {
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const close = () => new Promise((closed) => {
        server.closeAllConnections?.()
        server.close(() => closed())
      })
      done({ url: `http://127.0.0.1:${server.address().port}`, close })
    })
  })
}

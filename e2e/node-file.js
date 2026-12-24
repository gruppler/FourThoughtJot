import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where global setup records the running node and app; see `global-setup.js`. */
// Playwright transpiles e2e files to CommonJS, which provides `__dirname`.
export const NODE_FILE = join(__dirname, '.node.json')

/**
 * `{ url, home, pids: { rhizome, health?, vite? }, healthUrl?, appUrl?, admin?, member? }` as
 * written by global setup; the optional fields are missing while it runs.
 */
export function readNode () {
  return JSON.parse(readFileSync(NODE_FILE, 'utf8'))
}

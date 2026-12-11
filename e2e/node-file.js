import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where global setup records the running node and app; see `global-setup.js`. */
export const NODE_FILE = join(__dirname, '.node.json')

/** `{ url, appUrl, admin, member, home, pids }` as written by global setup. */
export function readNode () {
  return JSON.parse(readFileSync(NODE_FILE, 'utf8'))
}

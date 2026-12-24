import { rm } from 'node:fs/promises'
import { isRunHome, stopOwnedGroup } from './fixtures/process-utils.js'
import { NODE_FILE, readNode } from './node-file.js'

/**
 * Stops the dev server, Self-Health, and the node recorded in `e2e/.node.json`, each only
 * when proven to be that run's (see `stopOwnedGroup`), deletes the record,
 * and deletes its HOME when it is a `jot-e2e-rhizome-*` directory directly in
 * the system temp dir. Every field of the record is optional.
 */
export default async function globalTeardown () {
  let node
  try {
    node = readNode()
  } catch {
    return
  }
  await stopOwnedGroup(node.pids?.vite, node.home, 'quasar')
  await stopOwnedGroup(node.pids?.health, node.home, 'self-health.py')
  await stopOwnedGroup(node.pids?.rhizome, node.home, 'cognicist_server')
  if (isRunHome(node.home)) await rm(node.home, { recursive: true, force: true })
  await rm(NODE_FILE, { force: true })
}

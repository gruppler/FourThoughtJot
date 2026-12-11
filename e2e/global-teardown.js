import { rm } from 'node:fs/promises'
import { isRunHome, ownsProcess, signalOwnedGroup } from './fixtures/process-utils.js'
import { NODE_FILE, readNode } from './node-file.js'

/**
 * Stops the process group led by `pid` when it is proven to be this run's
 * (see `ownsProcess`): SIGTERM, then SIGKILL after 10 s if it still runs and
 * is still the run's. An unproven pid is never signalled.
 */
async function stopOwned (pid, home, command) {
  if (!signalOwnedGroup(pid, home, command, 'SIGTERM')) return
  const deadline = Date.now() + 10_000
  while (ownsProcess(pid, home, command) && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100))
  }
  signalOwnedGroup(pid, home, command, 'SIGKILL')
}

/**
 * Stops the dev server and the node recorded in `e2e/.node.json`, when they
 * are proven to be that run's, deletes the record, and deletes its HOME when
 * it is a `jot-e2e-rhizome-*` directory directly in the system temp dir.
 * Every field of the record is optional.
 */
export default async function globalTeardown () {
  let node
  try {
    node = readNode()
  } catch {
    return
  }
  await stopOwned(node.pids?.vite, node.home, 'quasar')
  await stopOwned(node.pids?.rhizome, node.home, 'cognicist_server')
  if (isRunHome(node.home)) await rm(node.home, { recursive: true, force: true })
  await rm(NODE_FILE, { force: true })
}

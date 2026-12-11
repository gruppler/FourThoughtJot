import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { NODE_FILE, readNode } from './node-file.js'

const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Signals a process group, escalating to SIGKILL, and waits for its leader to exit. */
async function killGroup (pid) {
  if (!pid) return
  const signal = (name) => {
    try {
      process.kill(-pid, name)
    } catch {}
  }
  signal('SIGTERM')
  const deadline = Date.now() + 10_000
  while (isAlive(pid) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100))
  signal('SIGKILL')
}

/** Stops the dev server and the node recorded by global setup and deletes the node's temporary HOME. */
export default async function globalTeardown () {
  let node
  try {
    node = readNode()
  } catch {
    return
  }
  await killGroup(node.pids?.vite)
  await killGroup(node.pids?.rhizome)
  // Only ever a directory global setup made under the system temp dir.
  if (node.home?.startsWith(tmpdir()) && node.home.includes('jot-e2e-rhizome-')) {
    await rm(node.home, { recursive: true, force: true })
  }
  await rm(NODE_FILE, { force: true })
}

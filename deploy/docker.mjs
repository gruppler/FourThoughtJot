// Runs Jot in its Docker image, so that an administrator can update it from
// Admin → Node as anywhere else.
//
// The image holds the version it was built with. An update (update.mjs) puts
// a newer one in the volume at JOT_DATA, and the image stays as it is. This
// starts the newer of the two, and starts over when the server exits to be
// replaced. Building a newer image, or removing the volume, puts the image's
// own version back in charge.

import { spawn } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RESTART_EXIT_CODE, compareVersions } from './update.mjs'

const IMAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const versionOf = (dir) =>
  readFile(path.join(dir, 'dist/pwa/version.json'), 'utf8').then((text) => JSON.parse(text).version ?? null).catch(() => null)

/** The folder of the copy to run: the volume's when it is newer than the image's. */
export async function newestCopy (image, data) {
  if (!data) return image
  // The folder itself, not the link, which an update moves under a running server.
  const updated = await realpath(path.join(data, 'current')).catch(() => null)
  const version = updated && await versionOf(updated)
  return version && compareVersions(version, await versionOf(image) ?? '0.0.0') > 0 ? updated : image
}

/** Runs the newest copy's server until it stops for good; resolves its exit code. */
export async function run ({ image = IMAGE, env = process.env, signals = process, stdio = 'inherit' } = {}) {
  let child = null
  let stopping = false
  const stop = (signal) => {
    stopping = true
    child?.kill(signal)
  }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
  try {
    while (!stopping) {
      const dir = await newestCopy(image, env.JOT_DATA)
      if (stopping) break
      const code = await new Promise((resolve, reject) => {
        // JOT_ROOT is read relative to the copy. JOT_LAUNCHER tells the server
        // that this process starts it again.
        child = spawn(process.execPath, [path.join(dir, 'deploy/serve.mjs')], { cwd: dir, env: { ...env, JOT_LAUNCHER: String(process.pid) }, stdio })
        child.on('error', reject)
        child.on('exit', (code) => resolve(code ?? 1))
      })
      if (code !== RESTART_EXIT_CODE) return stopping ? 0 : code
    }
    return 0
  } finally {
    signals.off('SIGTERM', stop)
    signals.off('SIGINT', stop)
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exit(await run())

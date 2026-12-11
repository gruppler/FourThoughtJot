import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { test } from '@playwright/test'
import { assertBuildPages } from './fixtures.js'

// Playwright transpiles e2e files to CommonJS, which provides `__dirname`.
const ROOT = resolve(__dirname, '../..')

test('build the Chrome extension', async () => {
  test.setTimeout(300_000)
  await promisify(execFile)('yarn', ['build:chrome'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
  await assertBuildPages(resolve(ROOT, 'dist/bex-chrome'))
})

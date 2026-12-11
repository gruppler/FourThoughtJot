import { defineConfig, devices } from '@playwright/test'

const BEX_PROJECTS = ['bex-chromium', 'bex-chromium-build']

/** The `--project` names on the command line; empty when none is given. */
function cliProjects (argv = process.argv) {
  const names = []
  argv.forEach((arg, i) => {
    if (arg.startsWith('--project=')) names.push(arg.slice('--project='.length))
    else if (arg === '--project' && argv[i + 1]) names.push(argv[i + 1])
  })
  return names
}

// Extension projects need only the node, so global setup skips the PWA dev server.
const selected = cliProjects()
if (selected.length && selected.every((name) => BEX_PROJECTS.includes(name))) {
  process.env.JOT_E2E_NO_APP = '1'
}

/**
 * End-to-end tests against a real Rhizome node. `e2e/global-setup.js` starts
 * the node and the PWA dev server and records both in `e2e/.node.json`;
 * Playwright's own `webServer` starts before `globalSetup`, too early to
 * receive the node URL, so it is not used. The specs share one node and run
 * one at a time. `bex-chromium` loads `dist/bex-chrome`, rebuilt first by
 * the `bex-chromium-build` project; the Firefox extension has its own smoke
 * script, `yarn e2e:firefox`.
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  globalSetup: './e2e/global-setup.js',
  globalTeardown: './e2e/global-teardown.js',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'pwa',
      testDir: './e2e/pwa',
      use: { ...devices['Desktop Chrome'] }
    },
    {
      name: 'bex-chromium-build',
      testDir: './e2e/bex',
      testMatch: 'build-chrome.setup.js'
    },
    {
      name: 'bex-chromium',
      testDir: './e2e/bex',
      testMatch: 'chromium.spec.js',
      dependencies: ['bex-chromium-build']
    }
  ]
})

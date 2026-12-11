import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests against a real Rhizome node. `e2e/global-setup.js` starts
 * the node and the PWA dev server and records both in `e2e/.node.json`;
 * Playwright's own `webServer` starts before `globalSetup`, too early to
 * receive the node URL, so it is not used. The specs share one node and run
 * one at a time. `bex-chromium` loads `dist/bex-chrome`, rebuilt first by
 * the `bex-chromium-build` project. `yarn e2e:chromium` runs it with
 * `JOT_E2E_NO_APP=1`, so global setup starts only the node. The Firefox
 * extension has its own smoke script, `yarn e2e:firefox`.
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

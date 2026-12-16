import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, expect, request, test as base } from '@playwright/test'
import { byTest, node, unique } from '../helpers.js'
import { serve, testCopy } from './fixtures.js'

// Playwright transpiles e2e files to CommonJS, which provides `__dirname`.
const BUILD = resolve(__dirname, '../../dist/bex-chrome')

/**
 * Playwright's bundled Chromium with a test copy of `dist/bex-chrome` loaded
 * into a throwaway profile. The `chromium` channel runs the full browser in
 * its new headless mode, which loads extensions; the headless shell does not.
 * `extensionId` comes from the background service worker's URL; `worker` is
 * that service worker.
 */
const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const copy = await testCopy(BUILD, node().url)
    const profile = await mkdtemp(join(tmpdir(), 'jot-e2e-chromium-'))
    let context
    try {
      context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        headless: true,
        args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`]
      })
      await use(context)
    } finally {
      await context?.close()
      await rm(profile, { recursive: true, force: true })
      await rm(copy, { recursive: true, force: true })
    }
  },
  worker: async ({ context }, use) => {
    await use(context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker'))
  },
  extensionId: async ({ worker }, use) => {
    await use(new URL(worker.url()).host)
  }
})

test('sets the node, logs in, stakes the selected text and logs out', async ({ context, worker, extensionId }) => {
  const { url: nodeUrl, member } = node()
  const pageUrl = (path) => `chrome-extension://${extensionId}/www/index.html#/${path}`
  const text = unique('E2E Chromium extension selection')
  const site = await serve(() => ({
    type: 'text/html; charset=utf-8',
    body: '<!doctype html><title>Selection source</title><p id="quote"></p>'
  }))

  try {
    const options = await context.newPage()
    await options.goto(pageUrl('options'))
    // The app layout's toolbar also has a `data-test="account"` button.
    const panel = options.locator('.options-page')
    await byTest(options, 'node-input').fill(nodeUrl)
    await byTest(options, 'save').click()
    await expect(options.locator('input[name="login_name"]')).toBeVisible()
    await expect(byTest(options, 'node-error')).toHaveCount(0)
    await expect(byTest(options, 'grant')).toHaveCount(0)
    expect(await options.evaluate((origin) => chrome.permissions.contains({ origins: [origin + '/*'] }), nodeUrl)).toBe(true)

    const rules = await worker.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())
    expect(rules).toHaveLength(1)
    expect(rules[0].id).toBe(1)
    expect(rules[0].condition.requestDomains).toEqual([new URL(nodeUrl).hostname])
    expect(rules[0].condition.urlFilter).toBe(`|${nodeUrl}/`)
    expect(rules[0].condition.initiatorDomains).toEqual([extensionId])
    expect(rules[0].action.requestHeaders).toEqual([{ header: 'origin', operation: 'set', value: nodeUrl }])

    await options.locator('input[name="login_name"]').fill(member.login)
    await options.locator('input[name="password"]').fill(member.password)
    await options.getByRole('button', { name: 'Log In' }).click()
    await expect(byTest(panel, 'account')).toBeVisible()

    const source = await context.newPage()
    await source.goto(site.url)
    await source.locator('#quote').evaluate((quote, value) => { quote.textContent = value }, text)
    const selected = await source.evaluate(() => {
      const range = document.createRange()
      range.selectNodeContents(document.getElementById('quote'))
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      return getSelection().toString()
    })
    expect(selected).toBe(text)
    // The context menu stores the selection as `popup.prefill`; the popup reads it from there.
    await options.evaluate((prefill) => chrome.storage.local.set({ 'popup.prefill': prefill }), {
      text: selected,
      url: source.url(),
      title: await source.title()
    })

    const popup = await context.newPage()
    await popup.goto(pageUrl('popup'))
    await expect(byTest(popup, 'thought')).toHaveValue(text)
    await expect(byTest(popup, 'context')).toHaveCount(0)
    await expect(byTest(popup, 'page-link')).toBeVisible()
    // Iris review is on by default and needs a model key the test node lacks:
    // "Stake directly" from the stake menu stakes without it.
    if (await byTest(popup, 'stake-mode').count()) {
      await byTest(popup, 'stake-mode').click()
      await byTest(popup, 'stake-mode-switch').click()
    } else {
      await byTest(popup, 'stake').click()
    }
    // Staking directly asks first.
    await byTest(popup, 'confirm-stake-ok').click()
    await expect(byTest(popup, 'success')).toBeVisible()

    const api = await request.newContext({ baseURL: nodeUrl })
    try {
      const login = await api.post('/api/account/login', { data: { login_name: member.login, password: member.password } })
      expect(login.status()).toBe(200)
      const list = await api.get('/api/fourthought/list', { params: { q: text } })
      expect(list.status()).toBe(200)
      const { entries } = await list.json()
      expect(entries.map((entry) => entry.thought)).toEqual([text])
    } finally {
      await api.dispose()
    }

    await byTest(panel, 'logout').click()
    await expect(byTest(panel, 'account')).toHaveCount(0)
    await expect(options.locator('input[name="login_name"]')).toBeVisible()
    const status = await options.evaluate(() => chrome.runtime.sendMessage({ type: 'rhizome', req: { method: 'GET', path: '/api/account' } }))
    expect(status).toMatchObject({ ok: true, res: { status: 200, data: { authenticated: false } } })
  } finally {
    await site.close()
  }
})

import { expect } from '@playwright/test'
import { readNode } from './node-file.js'

export const node = () => readNode()

/** A thought text no other test or run has used. */
let counter = 0
export function unique (label) {
  counter++
  return `${label} ${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 7)}`
}

export const byTest = (scope, name) => scope.locator(`[data-test="${name}"]`)

/** Signs in through the login page as `who` (`'member'` or `'admin'`) and waits for the app shell. */
export async function login (page, who = 'member', { irisReview = false, confirmStakes = false } = {}) {
  const { appUrl, [who]: account } = node()
  // Stake stakes at once unless a test asks for Iris review (Rhizome's default).
  await page.addInitScript((on) => localStorage.setItem('fourthought-iris-review', on ? '1' : '0'), irisReview)
  // Nor does it ask first, unless a test asks for that. The setting is written
  // from a static file of the app's origin, before the app runs and reads it.
  // (Not favicon.ico, which Playwright refuses to load once a spec sets a route.)
  await page.goto(`${appUrl}/icons/favicon-32x32.png`)
  await page.evaluate((on) => new Promise((resolve, reject) => {
    const req = indexedDB.open('jot', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('kv')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('kv', 'readwrite')
      const store = tx.objectStore('kv')
      const read = store.get('settings')
      read.onsuccess = () => store.put({ ...(read.result ?? {}), confirmStakes: on }, 'settings')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }), confirmStakes)
  await page.goto(`${appUrl}/login`)
  await page.locator('input[name="login_name"]').fill(account.login)
  await page.locator('input[name="password"]').fill(account.password)
  await page.getByRole('button', { name: 'Log In' }).click()
  await expect(byTest(page, 'account')).toBeVisible()
  return account
}

/** Picks the q-btn-toggle option labelled `name` inside the `data-test` group `group` within `scope`. */
export async function pick (scope, group, name) {
  await byTest(scope, group).getByRole('button', { name }).click()
}

/**
 * Opens `/compose`, the compose dialog's deep link, and resolves the dialog;
 * the feed renders behind it, so composer controls are found inside it.
 */
export async function openCompose (page) {
  await page.goto(`${node().appUrl}/compose`)
  const dialog = byTest(page, 'compose-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

/** Opens the compose dialog, types `text` and stakes it with the current settings. */
export async function stakeThought (page, text, { type, tier } = {}) {
  const dialog = await openCompose(page)
  if (type) await pick(dialog, 'type', type)
  if (tier) await pick(dialog, 'tier', tier)
  await byTest(dialog, 'thought').fill(text)
  await byTest(dialog, 'stake').click()
  return dialog
}

/** Stakes `payload` directly on the node as the page's signed-in account and resolves the entry. */
export async function stakeViaApi (page, payload) {
  const { appUrl } = node()
  const account = await page.request.get(`${appUrl}/api/account`)
  const { csrf_token: csrf } = await account.json()
  const response = await page.request.post(`${appUrl}/api/fourthought/stake`, {
    headers: { 'X-Rhizome-CSRF': csrf },
    data: { type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.5, valence: 0, ...payload }
  })
  expect(response.status(), await response.text()).toBeLessThan(400)
  return response.json()
}

/** The node's entries whose text matches `q`, read with the page's session. */
export async function listOnNode (page, q, extra = {}) {
  const { appUrl } = node()
  const response = await page.request.get(`${appUrl}/api/fourthought/list`, { params: { q, ...extra } })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()).entries
}

/** The feed card whose thought text is exactly `text`. */
export function card (page, text) {
  return page.locator('.thought-card').filter({ has: page.locator('[data-test="thought"]', { hasText: text }) })
}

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
export async function login (page, who = 'member') {
  const { appUrl, [who]: account } = node()
  await page.goto(`${appUrl}/login`)
  await page.locator('input[name="login_name"]').fill(account.login)
  await page.locator('input[name="password"]').fill(account.password)
  await page.getByRole('button', { name: 'Log In' }).click()
  await expect(byTest(page, 'account')).toBeVisible()
  return account
}

/** Picks the q-btn-toggle option labelled `name` inside the `data-test` group `group`. */
export async function pick (page, group, name) {
  await byTest(page, group).getByRole('button', { name }).click()
}

/** Opens the composer, types `text` and stakes it with the current settings. */
export async function stakeThought (page, text, { type, tier } = {}) {
  const { appUrl } = node()
  await page.goto(`${appUrl}/compose`)
  if (type) await pick(page, 'type', type)
  if (tier) await pick(page, 'tier', tier)
  await byTest(page, 'thought').fill(text)
  await byTest(page, 'stake').click()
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

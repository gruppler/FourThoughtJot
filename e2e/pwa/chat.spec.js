import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

// The e2e node has no model key, and Rhizome retries a failed provider call
// rather than failing the run. The run's step still comes back over the
// websocket through the dev proxy, which is the hop this checks, with the
// history save and the run itself.
test('a chat message is kept on the node, and the run reports its steps live', async ({ page }) => {
  await login(page, 'admin')
  await page.goto(`${node().appUrl}/chat`)
  await expect(byTest(page, 'empty')).toBeVisible()
  // The node proposes Iris's stakes for confirmation (or, stock 0.1.8, holds them for review), so there is nothing to warn about.
  const runs = await (await page.request.get(`${node().appUrl}/api/chat/runs`)).json()
  const queue = await page.request.get(`${node().appUrl}/api/chat/stakes`)
  expect(Boolean(runs.features?.includes('stake_confirmation')) || (queue.ok() && (await queue.json()).review)).toBe(true)
  await expect(byTest(page, 'unconfirmed')).toHaveCount(0)

  const input = page.locator('textarea')
  await input.fill('Hello from the e2e test')
  await input.press('Enter')
  await expect(byTest(page, 'message-user')).toContainText('Hello from the e2e test')
  await expect(byTest(page, 'steps')).toBeVisible({ timeout: 30_000 })
  await expect(byTest(page, 'step')).not.toHaveText('Working…')
  if (process.env.JOT_E2E_SHOT) await page.screenshot({ path: process.env.JOT_E2E_SHOT })

  await page.reload()
  await expect(byTest(page, 'message-user')).toContainText('Hello from the e2e test')
  // Its answer is still under way: the page takes it up again rather than offering to ask again.
  await expect(byTest(page, 'running')).toBeVisible()
  await expect(byTest(page, 'unanswered')).toHaveCount(0)
})

for (const width of [390, 1280]) {
  test(`the thought search and the commands never show together at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await login(page, 'admin')
    await page.goto(`${node().appUrl}/chat`)
    const commands = byTest(page, 'chat-commands')
    const search = byTest(page, 'chat-reference-search')
    await byTest(page, 'chat-reference-open').click()
    await expect(search).toBeFocused()
    await byTest(page, 'chat-commands-open').click()
    await expect(commands).toBeVisible()
    await expect(search).toBeHidden()
    await byTest(page, 'chat-reference-open').click()
    await expect(commands).toBeHidden()
    await expect(search).toBeFocused()
  })
}

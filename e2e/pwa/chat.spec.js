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
  // The node proposes Iris's stakes for confirmation, so there is nothing to warn about.
  const runs = await page.request.get(`${node().url}/api/chat/runs`, { headers: { cookie: (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } })
  expect((await runs.json()).features).toContain('stake_confirmation')
  await expect(byTest(page, 'unconfirmed')).toHaveCount(0)

  const input = page.locator('textarea')
  await input.fill('Hello from the e2e test')
  await input.press('Enter')
  await expect(byTest(page, 'message-user')).toContainText('Hello from the e2e test')
  await expect(byTest(page, 'steps')).toBeVisible({ timeout: 30_000 })
  await expect(byTest(page, 'step')).not.toHaveText('Thinking…')
  if (process.env.JOT_E2E_SHOT) await page.screenshot({ path: process.env.JOT_E2E_SHOT })

  await page.reload()
  await expect(byTest(page, 'message-user')).toContainText('Hello from the e2e test')
  await expect(byTest(page, 'unanswered')).toBeVisible()
})

import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

// A long conversation, saved straight to the node.
async function seed (page, count) {
  await page.evaluate(async (count) => {
    const account = await (await fetch('/api/account')).json()
    const current = await (await fetch('/api/chat/history')).json()
    const messages = Array.from({ length: count }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      content: `Message ${i}. ` + 'A line of the conversation, long enough to wrap on a narrow screen. '.repeat(3)
    }))
    const response = await fetch('/api/chat/history', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Rhizome-CSRF': account.csrf_token },
      body: JSON.stringify({ speaker_id: current.speaker_id, revision: current.revision, messages })
    })
    if (!response.ok) throw new Error(await response.text())
  }, count)
}

const topOf = (page, index) => page.locator(`[data-message-index="${index}"]`).evaluate((el) =>
  el.getBoundingClientRect().top - el.closest('[data-test="messages"]').getBoundingClientRect().top)

test('the chat keeps the reader\'s place through a refresh and leaving it, and the bottom stays the bottom', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/chat`)
  await seed(page, 30)
  await page.reload()
  const messages = byTest(page, 'messages')
  await expect(page.locator('[data-message-index="29"]')).toBeVisible()
  // Scrolled up to message 10, a little way into it.
  await page.locator('[data-message-index="10"]').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await messages.evaluate((el) => { el.scrollTop += 15 })
  await page.waitForTimeout(400)
  const before = await topOf(page, 10)

  await page.reload()
  await expect(page.locator('[data-message-index="10"]')).toBeVisible()
  expect(Math.abs(await topOf(page, 10) - before)).toBeLessThan(2)

  await page.goto(node().appUrl)
  await page.goBack()
  await expect(page.locator('[data-message-index="10"]')).toBeVisible()
  expect(Math.abs(await topOf(page, 10) - before)).toBeLessThan(2)

  // Back at the bottom, it opens at the bottom.
  await messages.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.locator('[data-message-index="29"]')).toBeInViewport()
  await seed(page, 0)
})

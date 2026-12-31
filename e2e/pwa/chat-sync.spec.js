import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

/** Saves `messages` as the conversation, as this page's own device would. */
async function save (page, messages) {
  const { appUrl } = node()
  const { csrf_token: csrf } = await (await page.request.get(`${appUrl}/api/account`)).json()
  const now = await (await page.request.get(`${appUrl}/api/chat/history`)).json()
  const saved = await page.request.put(`${appUrl}/api/chat/history`, {
    headers: { 'X-Rhizome-CSRF': csrf },
    data: { speaker_id: now.speaker_id, revision: now.revision, messages }
  })
  expect(saved.status()).toBe(200)
}

// The other chat specs start from an empty conversation.
test.afterEach(async ({ page }) => {
  await page.goto('about:blank')
  await save(page, [])
})

test('a chat open on one device follows what happens to it on another', async ({ page, browser }) => {
  // Two devices sign in.
  test.slow()
  await login(page, 'admin')
  const { features = [] } = await (await page.request.get(`${node().appUrl}/api/chat/runs`)).json()
  // Within one check of the timer, or at once where the node says so.
  const timeout = features.includes('chat_events') ? 5000 : 20_000
  await save(page, [{ role: 'user', content: 'First question' }, { role: 'assistant', content: 'First answer' }])
  await page.goto(`${node().appUrl}/chat`)
  await expect(byTest(page, 'message-user')).toHaveText(/First question/)

  const other = await browser.newContext()
  try {
    const phone = await other.newPage()
    await login(phone, 'admin')
    await phone.goto(`${node().appUrl}/chat`)
    await expect(byTest(phone, 'message-user')).toHaveCount(1)
    await page.waitForTimeout(1000)

    // A question asked there shows here, with its answer under way (the e2e node has no model, and keeps trying).
    await phone.locator('textarea').fill('Asked on the phone')
    await phone.locator('textarea').press('Enter')
    await expect(byTest(page, 'message-user').last()).toContainText('Asked on the phone', { timeout })
    await expect(byTest(page, 'running')).toBeVisible({ timeout })
    await expect(byTest(page, 'unanswered')).toHaveCount(0)
    if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/chat-sync.png` })

    // Stopped there, it goes here too.
    await byTest(phone, 'stop').click()
    await expect(byTest(phone, 'message-user')).toHaveCount(1)
    await expect(byTest(page, 'message-user')).toHaveCount(1, { timeout })
    await expect(byTest(page, 'running')).toHaveCount(0, { timeout })
  } finally {
    await other.close()
  }
})

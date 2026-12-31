import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

test.skip(() => !node().healthUrl, 'needs a Self-Health checkout (SELF_HEALTH_DIR)')

const api = () => `${node().appUrl}/apps/self-health/api/nurse`

/** Saves `messages` as the conversation with the Nurse, as another device would. */
async function save (page, messages) {
  const { csrf_token: csrf } = await (await page.request.get(`${node().appUrl}/api/account`)).json()
  const now = await (await page.request.get(`${api()}/history`)).json()
  const saved = await page.request.put(`${api()}/history`, {
    headers: { 'X-Rhizome-CSRF': csrf },
    data: { speaker_id: now.speaker_id, revision: now.revision, messages }
  })
  expect(saved.status()).toBe(200)
}

test('the conversation with the Nurse follows what happens to it on another device', async ({ page, browser }) => {
  test.slow()
  await login(page)
  const answer = await page.request.get(`${api()}/conversation`)
  test.skip(answer.status() === 404, 'this Self-Health does not say when the conversation changes')
  const listening = page.waitForEvent('websocket', (ws) => ws.url().endsWith('/apps/self-health/ws/nurse-events'))
  await save(page, [])
  await page.goto(`${node().appUrl}/health/chat`)
  await listening
  await expect(byTest(page, 'composer')).toBeVisible()
  await page.waitForTimeout(1000)

  const other = await browser.newContext()
  try {
    const phone = await other.newPage()
    await login(phone)
    // Well within the 15 seconds of the timer.
    await save(phone, [{ role: 'user', content: 'Was that usual?' }, { role: 'assistant', content: 'It was.' }])
    await expect(byTest(page, 'message-user')).toContainText('Was that usual?', { timeout: 5000 })
    if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/nurse-sync.png` })
    await save(phone, [])
    await expect(byTest(page, 'message-user')).toHaveCount(0, { timeout: 5000 })
  } finally {
    await other.close()
  }
})

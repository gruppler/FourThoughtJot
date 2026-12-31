import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

// The other chat specs start from an empty conversation.
test.afterEach(async ({ page }) => {
  await page.goto('about:blank')
  const { appUrl } = node()
  const { csrf_token: csrf } = await (await page.request.get(`${appUrl}/api/account`)).json()
  const history = await (await page.request.get(`${appUrl}/api/chat/history`)).json()
  const cleared = await page.request.put(`${appUrl}/api/chat/history`, { headers: { 'X-Rhizome-CSRF': csrf }, data: { ...history, messages: [] } })
  expect(cleared.status()).toBe(200)
})

test('Iris is given the whole thread referred to, and the message says so', async ({ page }) => {
  await login(page, 'admin')
  const { features = [] } = await (await page.request.get(`${node().appUrl}/api/chat/runs`)).json()
  test.skip(!features.includes('thread_references'), 'this node cannot load a thread for an answer')
  const root = await stakeViaApi(page, { thought: unique('E2E thread root') })
  const reply = await stakeViaApi(page, { thought: unique('E2E thread reply'), reply_to: root.id })

  await page.goto(`${node().appUrl}/t/${root.id}`)
  await expect(page.getByText(reply.thought)).toBeVisible()
  await byTest(page, 'discuss').click()
  await expect(page).toHaveURL(/\/chat$/)
  await expect(byTest(page, 'chat-reference')).toContainText('Whole thread')
  const shots = process.env.JOT_E2E_SHOTS
  if (shots) await page.screenshot({ path: `${shots}/chat-thread-attached.png` })

  const sent = page.waitForResponse((r) => r.url().endsWith('/api/chat/run'))
  await page.locator('textarea').fill('What does this thread come to?')
  await page.locator('textarea').press('Enter')
  const run = await sent
  expect(run.status()).toBe(200)
  expect(run.request().postDataJSON().threads).toEqual([{ id: String(root.id), peer_id: null }])
  await expect(byTest(page, 'message-reference')).toContainText('Whole thread')
  if (shots) {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.screenshot({ path: `${shots}/chat-thread-sent.png` })
  }
})

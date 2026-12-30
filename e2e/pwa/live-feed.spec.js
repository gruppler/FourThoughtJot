import { expect, test } from '@playwright/test'
import { byTest, card, login, node, stakeViaApi, unique } from '../helpers.js'

test('offers a thought staked elsewhere while the feed is open', async ({ page, browser }) => {
  test.setTimeout(90000)
  await login(page)
  const there = unique('E2E thought already there')
  await stakeViaApi(page, { thought: there })
  await page.goto(`${node().appUrl}/`)
  await expect(byTest(page, 'feed-item').first()).toBeVisible()

  // Someone else stakes, from their own session.
  const other = await browser.newPage()
  await login(other, 'admin')
  const text = unique('E2E thought from elsewhere')
  await stakeViaApi(other, { thought: text })
  await other.close()

  const pill = byTest(page, 'show-new')
  await expect(pill).toBeVisible({ timeout: 45000 })
  await expect(card(page, text)).toHaveCount(0)
  await pill.click()
  await expect(byTest(page, 'feed-item').first()).toContainText(text)
  await expect(pill).toHaveCount(0)

  // A line parts it from what was there before.
  const line = byTest(page, 'read-line')
  await expect(line).toBeVisible()
  const top = async (locator) => (await locator.boundingBox()).y
  await expect.poll(async () => await top(card(page, text)) < await top(line) && await top(line) < await top(card(page, there))).toBe(true)
  if (process.env.JOT_E2E_SHOTS) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/read-line.png` })
  }
})

test('a reply elsewhere moves its thread to the top, marked as new', async ({ page, browser }) => {
  test.setTimeout(90000)
  await login(page)
  const capabilities = await (await page.request.get(`${node().appUrl}/api/fourthought/capabilities`)).json()
  test.skip(!capabilities.features?.includes('activity_order'), 'this node orders the feed by time only')
  const old = unique('E2E thought that gets an answer')
  const root = await stakeViaApi(page, { thought: old })
  await stakeViaApi(page, { thought: unique('E2E thought staked after it') })
  await page.goto(`${node().appUrl}/`)
  await expect(byTest(page, 'feed-item').first()).not.toContainText(old)

  // Someone else answers the older thought, from their own session.
  const other = await browser.newPage()
  await login(other, 'admin')
  const answer = unique('E2E reply from elsewhere')
  await stakeViaApi(other, { thought: answer, reply_to: root.id })
  await other.close()

  const pill = byTest(page, 'show-new')
  await expect(pill).toContainText('New activity', { timeout: 45000 })
  await pill.click()
  const top = byTest(page, 'feed-item').first()
  await expect(top).toContainText(old)
  await expect(byTest(top, 'last-reply')).toContainText('New replies')

  // Reading the thread sees the reply; back on the feed it is no longer new.
  await byTest(top, 'last-reply').click()
  await expect(page).toHaveURL(/\/t\//)
  await expect(card(page, answer)).toBeVisible()
  await page.goBack()
  await expect(byTest(card(page, old), 'last-reply')).toContainText('Latest reply')
})

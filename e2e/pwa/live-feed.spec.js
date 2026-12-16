import { expect, test } from '@playwright/test'
import { byTest, card, login, node, stakeViaApi, unique } from '../helpers.js'

test('offers a thought staked elsewhere while the feed is open', async ({ page, browser }) => {
  test.setTimeout(90000)
  await login(page)
  await stakeViaApi(page, { thought: unique('E2E thought already there') })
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
})

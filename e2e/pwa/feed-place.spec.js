import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('Back returns to the feed\'s place after a refresh, even with new thoughts above; the feed opened anew starts at the top', async ({ page }) => {
  await login(page)
  for (let i = 0; i < 12; i++) await stakeViaApi(page, { thought: unique(`Feed place ${i}`) })
  await page.goto(node().appUrl)
  const cards = page.locator('[data-entry-id]')
  await expect(cards.nth(10)).toBeVisible()
  const target = cards.nth(8)
  await target.scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 200)
  await page.waitForTimeout(300)
  const id = await target.getAttribute('data-entry-id')
  const top = (await target.boundingBox()).y
  await target.locator('[data-test="thought"]').click()
  await expect(page).toHaveURL(/\/t\//)
  await page.reload()
  await page.waitForLoadState('networkidle')
  await stakeViaApi(page, { thought: unique('Arrived while away') })
  await page.goBack()
  const back = page.locator(`[data-entry-id="${id}"]`)
  await expect(back).toBeVisible()
  await expect.poll(async () => Math.abs((await back.boundingBox()).y - top)).toBeLessThan(2)

  // Opened anew from the nav: the newest, at the top.
  await target.locator('[data-test="thought"]').click()
  await expect(page).toHaveURL(/\/t\//)
  await page.locator('a[href="/"]').first().click()
  await expect(page).toHaveURL(new RegExp(`${node().appUrl}/?$`))
  await expect(cards.first()).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(1)
  await expect(byTest(page, 'feed-error')).toHaveCount(0)
})

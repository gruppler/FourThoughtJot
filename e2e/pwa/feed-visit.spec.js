import { expect, test } from '@playwright/test'
import { byTest, card, login, node, stakeViaApi, unique } from '../helpers.js'

test('another device shows what is new, and continues where the account left off', async ({ page, browser }) => {
  test.setTimeout(90000)
  await login(page)
  const capabilities = await (await page.request.get(`${node().appUrl}/api/fourthought/capabilities`)).json()
  test.skip(!capabilities.features?.includes('feed_position'), 'this node does not keep the place')
  const saved = async () => (await page.request.get(`${node().appUrl}/api/account/feed-position`)).json()

  // The first device catches up, then reads down to an older thought.
  const other = await browser.newPage()
  await login(other, 'admin')
  const old = []
  for (let i = 0; i < 14; i++) old.push(unique(`Visit old ${i}`)) && await stakeViaApi(other, { thought: old.at(-1) })
  await page.goto(`${node().appUrl}/`)
  await expect(card(page, old.at(-1))).toBeVisible()
  // Down through whatever is new to this account, page after page, to the end.
  const newest = await page.evaluate(async () => (await (await fetch('/api/fourthought/list?roots=1&sort=activity&limit=1')).json()).entries[0].last_activity)
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    return Date.parse((await saved()).seen)
  }).toBeGreaterThanOrEqual(Math.floor(Date.parse(newest)))
  await card(page, old[4]).evaluate((el) => window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 200))
  await expect.poll(async () => (await saved()).place).not.toBeNull()
  await page.waitForTimeout(1500)
  const { seen, place } = await saved()

  // More arrive, enough to push the line off the screen.
  const fresh = []
  for (let i = 0; i < 12; i++) fresh.push(unique(`Visit new ${i}`)) && await stakeViaApi(other, { thought: fresh.at(-1) })
  await other.close()

  // A second device: a browser that has never opened Jot.
  const context = await browser.newContext({ viewport: { width: 390, height: 780 } })
  const phone = await context.newPage()
  await login(phone)
  await phone.goto(`${node().appUrl}/`)
  const button = byTest(phone, 'continue')
  await expect(button).toHaveText(/12 new · Continue where you left off/)
  await expect.poll(() => phone.evaluate(() => window.scrollY)).toBe(0)
  expect((await saved()).seen).toBe(seen)
  if (process.env.JOT_E2E_SHOTS) {
    await phone.waitForTimeout(400)
    await phone.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/feed-visit.png` })
  }
  await button.click()
  await expect(button).toHaveCount(0)
  const kept = Date.parse(place)
  const tops = await phone.locator('[data-entry-id]').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
  expect(tops.some((top) => top > 60 && top < 260)).toBe(true)
  await expect(phone.locator('[data-entry-id]').filter({ hasText: /Visit old [345] / }).first()).toBeInViewport()
  expect(kept).toBeGreaterThan(0)
  // Skipping past the new ones does not count them as seen.
  await phone.waitForTimeout(500)
  expect((await saved()).seen).toBe(seen)
  if (process.env.JOT_E2E_SHOTS) await phone.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/feed-continued.png` })

  // Coming down from the top to the line does.
  const again = await context.newPage()
  await again.goto(`${node().appUrl}/`)
  await expect(byTest(again, 'continue')).toBeVisible()
  await byTest(again, 'read-line').scrollIntoViewIfNeeded()
  await expect.poll(async () => (await saved()).seen).not.toBe(seen)
  await context.close()
})

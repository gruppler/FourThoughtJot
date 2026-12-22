import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

/** The distances from the viewport's left and right edges to `locator`'s box. */
async function insets (page, locator) {
  const box = await locator.boundingBox()
  const width = await page.evaluate(() => document.documentElement.clientWidth)
  return { left: Math.round(box.x * 10) / 10, right: Math.round((width - box.x - box.width) * 10) / 10 }
}

test.describe('on a 390px phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the feed and thread columns are centred, with equal insets', async ({ page }) => {
    await login(page)
    const root = await stakeViaApi(page, { thought: unique('E2E layout root') })
    const reply = await stakeViaApi(page, { thought: unique('E2E layout reply'), reply_to: root.id })
    await stakeViaApi(page, { thought: unique('E2E layout nested reply'), reply_to: reply.id })

    await page.goto(node().appUrl)
    const feedCard = page.locator('.feed-page .thought-card').first()
    await expect(feedCard).toBeVisible()
    const feed = await insets(page, feedCard)
    expect(feed.left).toBeGreaterThan(0)
    expect(feed.right).toBe(feed.left)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

    await page.goto(`${node().appUrl}/t/${root.id}`)
    const threadCard = page.locator('.thread-page [data-test="node"][data-depth="0"] .thought-card')
    await expect(threadCard).toBeVisible()
    const thread = await insets(page, threadCard)
    expect(thread.left).toBeGreaterThan(0)
    expect(thread.right).toBe(thread.left)
    // Every card, however deep, stays inside the column, and its footer fits.
    await expect(page.locator('.thread-page [data-test="node"][data-depth="2"] .thought-card')).toBeVisible()
    const cards = await page.locator('.thread-page .thought-card').evaluateAll((els) => els.map((el) => ({
      right: el.getBoundingClientRect().right,
      footerOverflow: el.querySelector('.thought-card__footer').scrollWidth - el.querySelector('.thought-card__footer').clientWidth
    })))
    expect(cards).toHaveLength(3)
    for (const card of cards) {
      expect(card.right).toBeLessThanOrEqual(390 - thread.left + 0.5)
      expect(card.footerOverflow).toBe(0)
    }
  })
})

// The reply composer is inset within the thread, so it is the narrowest place
// the composer's buttons have to fit, and Review with its caret is the widest set.
for (const width of [320, 360, 390, 440]) {
  test.describe(`on a ${width}px screen`, () => {
    test.use({ viewport: { width, height: 844 } })

    test('the reply composer fits, with nothing to scroll sideways', async ({ page }) => {
      await login(page, 'admin', { irisReview: true })
      const root = await stakeViaApi(page, { thought: unique('E2E reply width root') })
      await page.goto(`${node().appUrl}/t/${root.id}`)
      await byTest(page.locator('[data-test="node"][data-depth="0"]'), 'reply').first().click()
      const composer = byTest(page, 'reply-composer')
      await byTest(composer, 'thought').fill('A reply')
      await expect(byTest(composer, 'stake-mode')).toBeVisible()
      await expect(composer.getByRole('button', { name: 'Reset' })).toBeVisible()

      const row = await composer.locator('.thought-composer__actions').evaluate((el) => ({
        right: el.getBoundingClientRect().right,
        width: el.clientWidth,
        buttons: [...el.querySelectorAll('.q-btn')].map((b) => {
          const r = b.getBoundingClientRect()
          return { name: b.dataset.test, right: r.right, width: r.width, top: Math.round(r.top) }
        })
      }))
      for (const button of row.buttons) expect(button.right, button.name).toBeLessThanOrEqual(row.right + 0.5)
      // On the narrowest phones Review may wrap to a second row.
      if (width >= 360) expect(new Set(row.buttons.map((button) => button.top)).size, 'one row').toBe(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    })
  })
}

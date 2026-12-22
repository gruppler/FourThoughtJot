import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('a vote raises the aggregate count, lists each voter and persists after reload', async ({ page, browser }) => {
  await login(page)
  const text = unique('E2E vote target')
  const entry = await stakeViaApi(page, { thought: text })

  await page.goto(`${node().appUrl}/t/${entry.id}?vote=1`)

  const aggregate = byTest(page, 'row-average')
  await expect(aggregate).toHaveCount(0)
  // Moves valence off its default so the stored vote is recognisable.
  const valence = byTest(page.locator('.vote-panel'), 'valence')
  await valence.focus()
  for (let i = 0; i < 5; i++) await valence.press('ArrowRight')
  await byTest(page, 'cast').click()
  await expect(aggregate).toContainText('1 vote')
  await expect(aggregate).toContainText('+0.05')

  await expect(byTest(page, 'row-mine')).toContainText('+0.05')

  await page.reload()
  await expect(aggregate).toContainText('1 vote')
  await expect(aggregate).toContainText('+0.05')
  // My vote comes back from Rhizome's reply listing, not only from this session.
  await expect(byTest(page, 'row-mine')).toContainText('+0.05')

  const admin = await browser.newContext()
  const adminPage = await admin.newPage()
  await login(adminPage, 'admin')
  const { csrf_token: csrf } = await (await adminPage.request.get(`${node().appUrl}/api/account`)).json()
  const vote = await adminPage.request.post(`${node().appUrl}/api/fourthought/vote`, {
    headers: { 'X-Rhizome-CSRF': csrf },
    data: { id: entry.id, verity: 0.5, valence: 0.05 }
  })
  expect(vote.status(), await vote.text()).toBeLessThan(400)
  await admin.close()

  await page.reload()
  await expect(aggregate).toContainText('2 votes')
  await expect(byTest(page, 'row-voter')).toHaveCount(1)
  await expect(byTest(page, 'strip-valence').locator('[data-test="mark-voter"]')).toHaveCount(1)
  if (process.env.JOT_E2E_SHOT) await page.locator('.vote-panel').screenshot({ path: process.env.JOT_E2E_SHOT })

  // The feed shows the count on the card without opening the vote panel.
  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(text)
  const card = page.locator('.thought-card', { hasText: text })
  await expect(byTest(card, 'votes')).toHaveText('2')
  await expect(byTest(card, 'vote')).toHaveAttribute('aria-label', /^Vote · 2 votes · Average:/)
  if (process.env.JOT_E2E_SHOT) {
    const shot = (name) => process.env.JOT_E2E_SHOT.replace(/\.png$/, `-${name}.png`)
    await page.locator('.q-page').screenshot({ path: shot('feed') })
    await byTest(card, 'vote').hover()
    await page.waitForSelector('.q-tooltip')
    await card.screenshot({ path: shot('card') })
    await page.mouse.move(0, 0)
    await page.setViewportSize({ width: 360, height: 800 })
    await page.locator('.q-page').screenshot({ path: shot('narrow') })
  }
})

test('voting and replying from the feed expand under the card', async ({ page }) => {
  await login(page)
  const text = unique('E2E inline target')
  await stakeViaApi(page, { thought: text, tier: 'local' })

  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(text)
  const item = page.locator('[data-test="feed-item"]', { hasText: text })
  await byTest(item, 'vote').click()
  await expect(page).toHaveURL(/\/\?q=/)
  const panel = byTest(item, 'inline-vote')
  await expect(panel).toBeVisible()
  await byTest(panel, 'cast').click()
  await expect(byTest(item, 'votes')).toHaveText('1')

  await byTest(item, 'reply').click()
  const reply = byTest(item, 'inline-reply')
  await expect(reply).toBeVisible()
  // The parent is local, so a reply cannot be global.
  await expect(byTest(reply, 'tier-limit')).toContainText("can't be more visible than its thought")
  await expect(reply.locator('[data-test="tier"] button').last()).toBeDisabled()
  if (process.env.JOT_E2E_SHOT) await page.locator('.q-page').screenshot({ path: process.env.JOT_E2E_SHOT.replace(/\.png$/, '-inline.png') })
})

// Samples the panel's height every frame for `ms`: an animated open or close
// passes through heights between none and full.
async function heights (page, selector, ms = 450) {
  return page.evaluate(async ({ selector, ms }) => {
    const seen = []
    const end = performance.now() + ms
    while (performance.now() < end) {
      const el = document.querySelector(selector)
      seen.push(el ? Math.round(el.getBoundingClientRect().height) : -1)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    return seen
  }, { selector, ms })
}

for (const where of ['feed', 'thread']) {
  test(`reply and vote slide open and shut on the ${where}, and fold when pressed again`, async ({ page }) => {
    await login(page)
    const text = unique(`E2E slide ${where}`)
    const entry = await stakeViaApi(page, { thought: text })
    if (where === 'feed') {
      await page.goto(node().appUrl)
      await byTest(page, 'q').fill(text)
      // The card shows before the search answers, which lists it anew; a form
      // opened in between comes back open, without sliding.
      await expect(page.locator('.thought-card')).toHaveCount(1)
      await expect(page).toHaveURL(/\?q=/)
    } else {
      await page.goto(`${node().appUrl}/t/${entry.id}`)
    }
    const card = page.locator('.thought-card', { hasText: text })
    await expect(card).toBeVisible()

    for (const [button, panel] of [['reply', 'inline-reply'], ['vote', 'inline-vote']]) {
      const selector = `[data-test="${panel}"]`
      await byTest(card, button).click()
      const opening = await heights(page, selector)
      const full = Math.max(...opening)
      expect(full).toBeGreaterThan(50)
      expect(opening.some((h) => h > 0 && h < full), `${button} opens gradually: ${opening}`).toBe(true)
      await byTest(card, button).click()
      const closing = await heights(page, selector)
      expect(closing.some((h) => h > 0 && h < full), `${button} closes gradually: ${closing}`).toBe(true)
      await expect(page.locator(selector)).toHaveCount(0)
    }
  })
}

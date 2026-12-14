import { expect, test } from '@playwright/test'
import { byTest, login, node, openCompose, stakeViaApi, unique } from '../helpers.js'

test('the timeline narrows the feed to whole days, kept in the URL', async ({ page }) => {
  await login(page)
  const text = unique('E2E timeline')
  await stakeViaApi(page, { thought: text })
  const today = new Date().toISOString().slice(0, 10)
  await page.goto(`${node().appUrl}/?from=2000-01-01&to=2000-01-02`)
  await expect(byTest(page, 'timeline')).toHaveAttribute('aria-label', 'Timeline: 2000-01-01 to 2000-01-02')
  await expect(page.locator('.thought-card', { hasText: text })).toHaveCount(0)
  await page.goto(`${node().appUrl}/?from=${today}`)
  await expect(page.locator('.thought-card', { hasText: text })).toHaveCount(1)
  await byTest(page, 'timeline').click()
  await expect(byTest(page, 'timeline-range')).toBeVisible()
  await byTest(page, 'timeline-all').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)
})

test('a saved speaker group filters the feed, and Back closes its dialog', async ({ page }) => {
  await login(page)
  const name = unique('E2E group').slice(0, 60)
  await page.goto(node().appUrl)
  await byTest(page, 'source').click()
  await byTest(page, 'group-custom').click()
  const dialog = byTest(page, 'speaker-group')
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/#speaker-group$/)
  await page.goBack()
  await expect(dialog).toHaveCount(0)

  await byTest(page, 'source').click()
  await byTest(page, 'group-custom').click()
  await byTest(dialog, 'group-name').fill(name)
  await byTest(dialog, 'group-speaker').first().click()
  await byTest(dialog, 'group-save').click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/[?&]group=group(:|%3A)/)
  await expect(byTest(page, 'source')).toHaveAttribute('aria-label', `Source: ${name}`)

  // Tidy the node: delete the group, which returns the feed to everyone.
  await byTest(page, 'source').click()
  await byTest(page, 'group-edit').click()
  await byTest(dialog, 'group-delete').click()
  await expect(dialog).toHaveCount(0)
  await expect(byTest(page, 'source')).toHaveAttribute('aria-label', 'Source: Everyone')
})

test('Stake offers Review and Stake directly, remembering the choice', async ({ page }) => {
  await login(page, 'member', { irisReview: true })
  const dialog = await openCompose(page)
  await byTest(dialog, 'thought').fill(unique('E2E direct stake'))
  await expect(byTest(dialog, 'stake')).toHaveText('Review')
  await byTest(dialog, 'stake-mode').click()
  const staked = page.waitForResponse((r) => r.url().includes('/api/fourthought/stake') && r.request().method() === 'POST')
  await byTest(page, 'stake-mode-switch').click()
  expect((await staked).status()).toBeLessThan(400)
  expect(await page.evaluate(() => localStorage.getItem('fourthought-iris-review'))).toBe('0')
})

import { expect, test } from '@playwright/test'
import { byTest, card, login, node, openCompose, pick, unique } from '../helpers.js'

/** The signed-in speaker's name as the node shows it to others. */
async function speakerName (page) {
  const response = await page.request.get(`${node().appUrl}/api/account`)
  const { speaker } = await response.json()
  return speaker.display_name
}

/** Skips where the node has no mentions or notification settings, as Rhizome 0.1.8 does not. */
async function needsMentions (page) {
  const answer = await page.request.get(`${node().appUrl}/api/account/notifications`)
  test.skip(answer.status() === 404, 'needs a Rhizome with mentions')
}

test('@ picks a speaker on this node, who is notified of the mention', async ({ page, browser }) => {
  await login(page, 'admin')
  await needsMentions(page)
  const adminName = await speakerName(page)

  const member = await browser.newContext()
  const memberPage = await member.newPage()
  await login(memberPage)
  const dialog = await openCompose(memberPage)
  const text = unique('E2E mention')
  const field = byTest(dialog, 'thought')
  await field.fill(`${text} cc `)
  await field.pressSequentially(`@${adminName.slice(0, 2)}`)
  const option = memberPage.locator('[data-test="mention-option"]', { hasText: `@${adminName}` })
  await expect(option).toBeVisible()
  await option.click()
  await expect(field).toHaveValue(`${text} cc @${adminName} `)
  // A question, so its type ink differs from the primary the composer leaves.
  await pick(dialog, 'type', 'Question')
  await byTest(dialog, 'stake').click()
  await expect(dialog).toBeHidden()

  await memberPage.goto(node().appUrl)
  const mention = byTest(card(memberPage, text), 'mention')
  await expect(mention).toHaveText(`@${adminName}`)
  await expect(mention).toHaveAttribute('href', /speaker=/)
  // In the thought's type ink, not the app's primary.
  const [color, ink] = await mention.evaluate((el) => {
    const probe = document.createElement('span')
    probe.style.color = getComputedStyle(el.closest('.thought-card')).getPropertyValue('--card-ink')
    el.after(probe)
    const colors = [getComputedStyle(el).color, getComputedStyle(probe).color]
    probe.remove()
    return colors
  })
  expect(color).toBe(ink)
  await member.close()

  await page.goto(node().appUrl)
  // Rhizome's worker gathers activity every few seconds; the button polls every 10.
  await expect(byTest(page, 'unread')).toBeVisible({ timeout: 40000 })
  await byTest(page, 'notifications').click()
  const item = page.locator('[data-test="notification"]', { hasText: 'mentioned you' }).first()
  await expect(item).toBeVisible()
  await item.click()
  await expect(page).toHaveURL(/\/t\/.+\?feedback=/)
  await expect(card(page, text)).toBeVisible()
})

test('Settings saves which activity notifies me', async ({ page }) => {
  await login(page)
  await needsMentions(page)
  await page.goto(`${node().appUrl}/settings`)
  const votes = byTest(byTest(page, 'notifications-card'), 'notify-votes')
  await expect(votes).toHaveAttribute('aria-checked', 'true')
  await votes.click()
  await expect(votes).toHaveAttribute('aria-checked', 'false')
  await page.reload()
  await expect(votes).toHaveAttribute('aria-checked', 'false')
  await votes.click()
  await expect(votes).toHaveAttribute('aria-checked', 'true')
})

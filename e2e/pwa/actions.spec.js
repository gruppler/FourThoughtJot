import { expect, test } from '@playwright/test'
import { byTest, card, login, node, stakeViaApi, unique } from '../helpers.js'

test('a reply to my thought arrives in Notifications and opens its thought', async ({ page, browser }) => {
  await login(page, 'admin')
  const text = unique('E2E notified parent')
  const parent = await stakeViaApi(page, { thought: text })

  const member = await browser.newContext()
  const memberPage = await member.newPage()
  await login(memberPage)
  await stakeViaApi(memberPage, { thought: unique('E2E notifying reply'), reply_to: parent.id })
  await member.close()

  await page.goto(node().appUrl)
  // Rhizome's worker gathers activity every few seconds; the button polls every 10.
  await expect(byTest(page, 'unread')).toBeVisible({ timeout: 40000 })
  await byTest(page, 'notifications').click()
  const item = page.locator('[data-test="notification"]', { hasText: 'replied to your thought' }).first()
  await expect(item).toBeVisible()
  await item.click()
  await expect(page).toHaveURL(/\/t\/.+\?feedback=/)
  await expect(card(page, text)).toBeVisible()
})

test('Reference cites a feed thought in the compose dialog', async ({ page }) => {
  await login(page)
  const text = unique('E2E referenced')
  await stakeViaApi(page, { thought: text })
  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(text)
  // The search applies after a pause and reloads the list; act on the card it shows.
  await expect(page).toHaveURL(/\?q=/)
  await expect(page.locator('.thought-card')).toHaveCount(1)
  await byTest(card(page, text), 'more').click()
  await page.locator('[data-test="reference"]').click()
  await expect(page).toHaveURL(/\/\?q=.*#compose$/)
  const dialog = byTest(page, 'compose-dialog')
  await expect(dialog).toContainText(text)
})

test('the thread\'s Iris button refers the chat to it, and /integrate brings it in', async ({ page }) => {
  // The member's conversation, so the chat spec's admin conversation is left alone.
  await login(page)
  const text = unique('E2E discussed')
  const entry = await stakeViaApi(page, { thought: text })
  await page.goto(`${node().appUrl}/t/${entry.id}`)
  await byTest(page, 'discuss').click()
  await expect(page).toHaveURL(/\/chat$/)
  await expect(byTest(page, 'chat-reference')).toContainText(text)
  await page.locator('textarea').fill('/integrate')
  await page.locator('textarea').press('Enter')
  // Rhizome's prompt, saved as the next message, links the thread.
  const prompt = byTest(page, 'thread-prompt').last()
  await expect(prompt).toHaveText('Integrate this thread.')
  await expect(prompt.locator('a')).toHaveAttribute('href', new RegExp(`/t/${entry.id}$`))
  // The node accepted the prepared run; the test node has no model key, so
  // the run itself may fail at the provider, but never on the preparation.
  const errors = (await byTest(page, 'error').allInnerTexts()).join(' | ')
  expect(errors).not.toMatch(/Prepared thread|Conversation changed|not found/)
})

test('Request feedback lists who can be asked', async ({ page }) => {
  await login(page)
  const text = unique('E2E feedback target')
  await stakeViaApi(page, { thought: text, tier: 'local' })
  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(text)
  // The search applies after a pause and reloads the list; act on the card it shows.
  await expect(page).toHaveURL(/\?q=/)
  await expect(page.locator('.thought-card')).toHaveCount(1)
  await byTest(card(page, text), 'more').click()
  await page.locator('[data-test="request-feedback-open"]').click()
  const dialog = page.locator('[data-test="request-feedback"]')
  await expect(dialog).toBeVisible()
  // The test node has no approved peers, so there is no one else to ask.
  await expect(dialog.locator('[data-test="no-speakers"], [data-test="speaker-option"]').first()).toBeVisible()
  await expect(byTest(dialog, 'request-send')).toBeDisabled()
  // The list's height eases as a search changes it.
  await expect(byTest(dialog, 'speakers-sizer')).toHaveCSS('transition', /height 0\.2s/)
  // Its list scrolls with the page's own scrollbar.
  // Read through locators, which wait for the list: it is replaced while the speakers reload.
  const bar = (el) => { const css = getComputedStyle(el); return `${css.scrollbarWidth} ${css.scrollbarColor}` }
  const page_ = await page.locator('html').evaluate(bar)
  await expect.poll(() => dialog.locator('.request-feedback__list').evaluate(bar)).toBe(page_)
  expect(page_).toMatch(/^thin /)
})

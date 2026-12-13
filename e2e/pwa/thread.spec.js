import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('the member replies to the admin\'s thought and the thread nests it', async ({ page, browser }) => {
  const root = unique('E2E admin root thought')
  const admin = await browser.newContext()
  const adminPage = await admin.newPage()
  await login(adminPage, 'admin')
  const entry = await stakeViaApi(adminPage, { thought: root })
  await admin.close()

  await login(page)
  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(root)
  await page.locator('[data-test="open"]', { hasText: root }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${entry.id}$`))

  const rootNode = page.locator('[data-test="node"][data-depth="0"]').filter({ hasText: root })
  await byTest(rootNode, 'reply').first().click()
  const composer = byTest(page, 'reply-composer')
  const reply = unique('E2E member reply')
  await byTest(composer, 'thought').fill(reply)
  await byTest(composer, 'stake').click()

  const nested = page.locator('[data-test="node"][data-depth="1"]')
  await expect(nested).toContainText(reply)

  await page.reload()
  await expect(page.locator('[data-test="node"][data-depth="0"]')).toContainText(root)
  await expect(page.locator('[data-test="node"][data-depth="1"]')).toContainText(reply)
})

// With statement selected (the default), a focused question is framed in the
// question's ink on the light theme and in its type colour on the dark one.
for (const [scheme, frame] of [['light', 'rgb(69, 39, 160)'], ['dark', 'rgb(126, 87, 194)']]) {
  test(`the focused question is framed in its own type, not the app's, on the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await login(page)
    const root = await stakeViaApi(page, { thought: unique('E2E focus root') })
    const question = await stakeViaApi(page, { type: 'question', thought: unique('E2E focus question'), reply_to: root.id })

    await page.goto(`${node().appUrl}/t/${question.id}`)
    const focused = page.locator('.thread-tree__node--focus .thought-card')
    await expect(focused).toBeVisible()
    const primary = await page.locator('.q-header').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(primary).toBe('rgb(156, 204, 101)')
    const style = await focused.evaluate((el) => {
      const s = getComputedStyle(el)
      return { outline: `${s.outlineColor} ${s.outlineWidth} ${s.outlineStyle}`, edge: s.borderLeftColor }
    })
    expect(style.outline).toBe(`${frame} 2px solid`)
    expect(style.outline).not.toContain(primary)
    expect(style.edge).toBe('rgb(126, 87, 194)')
  })
}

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

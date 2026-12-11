import { expect, test } from '@playwright/test'
import { byTest, card, listOnNode, login, node, stakeViaApi, unique } from '../helpers.js'

test('the feed button opens the compose dialog in place, and Close dismisses it', async ({ page }) => {
  await login(page)
  await page.goto(node().appUrl)
  await byTest(page, 'compose').click()
  const dialog = byTest(page, 'compose-dialog')
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(`${node().appUrl}/`)
  await byTest(dialog, 'compose-close').click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(`${node().appUrl}/`)
})

test('/compose?text= opens the dialog prefilled, and closing goes to the feed', async ({ page }) => {
  await login(page)
  const text = unique('E2E shared text')
  await page.goto(`${node().appUrl}/compose?text=${encodeURIComponent(text)}`)
  const dialog = byTest(page, 'compose-dialog')
  await expect(byTest(dialog, 'thought')).toHaveValue(text)
  await expect(page).toHaveURL(`${node().appUrl}/compose`)
  await byTest(dialog, 'compose-close').click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(`${node().appUrl}/`)
})

test('Reply on a feed card composes a reply to it in the dialog', async ({ page }) => {
  await login(page)
  const parent = unique('E2E feed reply parent')
  const entry = await stakeViaApi(page, { thought: parent })

  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(parent)
  await byTest(card(page, parent), 'reply').click()
  const dialog = byTest(page, 'compose-dialog')
  await expect(byTest(dialog, 'reply-target')).toContainText(parent)
  await expect(page).toHaveURL(`${node().appUrl}/`)

  const reply = unique('E2E feed reply')
  await byTest(dialog, 'thought').fill(reply)
  await byTest(dialog, 'stake').click()
  await expect(dialog).toHaveCount(0)

  const staked = await listOnNode(page, reply)
  expect(staked).toHaveLength(1)
  expect(staked[0].reply_to).toBe(entry.id)
})

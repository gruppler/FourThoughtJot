import { expect, test } from '@playwright/test'
import { byTest, listOnNode, login, openCompose, unique } from '../helpers.js'

test('a stake made offline is sent exactly once when back online', async ({ page, context }) => {
  await login(page)
  const dialog = await openCompose(page)
  const text = unique('E2E offline thought')
  await byTest(dialog, 'thought').fill(text)

  await context.setOffline(true)
  await byTest(dialog, 'stake').click()
  const badge = byTest(page, 'outbox-badge')
  await expect(badge).toHaveText('1')

  await context.setOffline(false)
  await expect(badge).toHaveCount(0)

  expect(await listOnNode(page, text)).toHaveLength(1)
  await page.reload()
  await expect(byTest(page, 'account')).toBeVisible()
  await expect(badge).toHaveCount(0)
  expect(await listOnNode(page, text)).toHaveLength(1)
})

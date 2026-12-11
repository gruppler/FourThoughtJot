import { expect, test } from '@playwright/test'
import { byTest, listOnNode, login, node, openCompose, pick, unique } from '../helpers.js'

test('stakes three manually entered rows in one run', async ({ page }) => {
  await login(page)
  const dialog = await openCompose(page)
  await pick(dialog, 'mode', 'Multi')

  const tag = unique('E2E multi')
  for (let i = 0; i < 3; i++) await byTest(dialog, 'add-row').click()
  const rows = byTest(dialog, 'row-thought')
  await expect(rows).toHaveCount(3)
  for (let i = 0; i < 3; i++) await rows.nth(i).fill(`${tag} row ${i + 1}`)

  await byTest(dialog, 'stake-all').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)
  await expect(dialog).toHaveCount(0)

  const entries = await listOnNode(page, tag)
  expect(entries.map((entry) => entry.thought).sort()).toEqual([1, 2, 3].map((n) => `${tag} row ${n}`))
})

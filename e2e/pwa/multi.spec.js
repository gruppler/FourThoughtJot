import { expect, test } from '@playwright/test'
import { byTest, listOnNode, login, node, openCompose, unique } from '../helpers.js'

test('stakes three thoughts in one run: two added, one split off', async ({ page }) => {
  await login(page)
  const dialog = await openCompose(page)
  const tag = unique('E2E multi')

  await byTest(dialog, 'thought').fill(`${tag} one. ${tag} two.`)
  await byTest(dialog, 'split').click()
  await expect(byTest(dialog, 'composer-thought')).toHaveCount(2)
  await byTest(dialog, 'add-thought').click()
  await expect(byTest(dialog, 'composer-thought')).toHaveCount(3)
  await byTest(dialog, 'thought').fill(`${tag} three.`)

  await expect(byTest(dialog, 'stake-all')).toHaveText('Stake all (3)')
  await byTest(dialog, 'stake-all').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)
  await expect(dialog).toHaveCount(0)

  const entries = await listOnNode(page, tag)
  expect(entries.map((entry) => entry.thought).sort()).toEqual(['one', 'three', 'two'].map((n) => `${tag} ${n}.`))
})

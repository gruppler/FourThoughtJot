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

test('reorders thoughts by dragging a strip, or the open one by its handle', async ({ page }) => {
  // Tall enough that every thought stays in view while dragging.
  await page.setViewportSize({ width: 900, height: 1000 })
  await login(page)
  const dialog = await openCompose(page)
  await byTest(dialog, 'thought').fill('Alpha. Bravo. Charlie.')
  await byTest(dialog, 'split').click()
  await byTest(dialog, 'other-thought').nth(1).click()
  await expect(byTest(dialog, 'thought')).toHaveValue('Charlie.')
  // Opening a thought eases the strips and then scrolls: let it settle.
  await page.waitForTimeout(600)
  const order = () => byTest(dialog, 'composer-thought').evaluateAll((els) =>
    els.map((e) => e.querySelector('textarea')?.value || e.textContent.match(/Alpha|Bravo|Charlie/)?.[0]))

  // Sortable follows the pointer in steps, and swaps once it is well inside the target.
  async function drag (from, to, at) {
    const a = await from.boundingBox()
    const b = await to.boundingBox()
    const [x0, y0, y1] = [a.x + Math.min(100, a.width / 2), a.y + a.height / 2, b.y + b.height * at]
    await page.mouse.move(x0, y0)
    await page.mouse.down()
    for (let i = 1; i <= 15; i++) await page.mouse.move(x0, y0 + (y1 - y0) * i / 15)
    await page.mouse.up()
  }

  await drag(byTest(dialog, 'other-thought').first(), byTest(dialog, 'other-thought').nth(1), 0.8)
  await expect.poll(order).toEqual(['Bravo', 'Alpha', 'Charlie.'])
  await page.waitForTimeout(300)
  await drag(byTest(dialog, 'drag-thought'), byTest(dialog, 'composer-thought').first(), 0.1)
  await expect.poll(order).toEqual(['Charlie.', 'Bravo', 'Alpha'])
  await expect(byTest(dialog, 'thought')).toHaveValue('Charlie.')
})

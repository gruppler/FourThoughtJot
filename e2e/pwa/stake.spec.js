import { expect, test } from '@playwright/test'
import { byTest, card, listOnNode, login, node, pick, stakeThought, unique } from '../helpers.js'

for (const tier of ['Private', 'Local', 'Global']) {
  test(`stakes a thought in the ${tier} tier`, async ({ page }) => {
    await login(page)
    const text = unique(`E2E ${tier} tier thought`)
    await stakeThought(page, text, { tier })

    await expect(page).toHaveURL(`${node().appUrl}/`)
    await expect(byTest(card(page, text), 'tier')).toHaveText(new RegExp(tier))
    const entries = await listOnNode(page, text)
    expect(entries).toHaveLength(1)
    expect(entries[0].tier).toBe(tier.toLowerCase())
  })
}

test('a question has verity disabled and stakes with verity 0.5', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/compose`)
  const verity = byTest(page, 'verity')
  await expect(verity).not.toHaveAttribute('aria-disabled', 'true')

  await pick(page, 'type', 'Question')
  await expect(verity).toHaveAttribute('aria-disabled', 'true')

  const text = unique('Is this E2E question answerable')
  await byTest(page, 'thought').fill(`${text}?`)
  await byTest(page, 'stake').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)

  const [entry] = await listOnNode(page, text)
  expect(entry.type).toBe('question')
  expect(entry.verity).toBe(0.5)
})

test('a two-sentence thought shows Rhizome\'s message inline and is not queued', async ({ page }) => {
  await login(page)
  const text = unique('E2E first claim')
  await stakeThought(page, `${text}. Then a second claim follows.`)

  await expect(page.getByRole('alert').filter({ hasText: 'Please split this into separate stakes' })).toBeVisible()
  await expect(page).toHaveURL(/\/compose$/)
  await expect(byTest(page, 'outbox-badge')).toHaveCount(0)
  expect(await listOnNode(page, text)).toHaveLength(0)
})

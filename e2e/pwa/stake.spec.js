import { expect, test } from '@playwright/test'
import { byTest, card, listOnNode, login, node, openCompose, pick, stakeThought, unique } from '../helpers.js'

for (const tier of ['Private', 'Local', 'Global']) {
  test(`stakes a thought in the ${tier} tier`, async ({ page }) => {
    await login(page)
    const text = unique(`E2E ${tier} tier thought`)
    await stakeThought(page, text, { tier })

    await expect(page).toHaveURL(`${node().appUrl}/`)
    await expect(byTest(page, 'compose-dialog')).toHaveCount(0)
    await expect(byTest(card(page, text), 'tier')).toHaveAttribute('aria-label', `Tier: ${tier}`)
    const entries = await listOnNode(page, text)
    expect(entries).toHaveLength(1)
    expect(entries[0].tier).toBe(tier.toLowerCase())
  })
}

test('asks before staking, and Back from the question keeps the draft', async ({ page }) => {
  await login(page, 'member', { confirmStakes: true })
  const dialog = await openCompose(page)
  const text = unique('E2E confirmed thought')
  await byTest(dialog, 'thought').fill(text)
  await byTest(dialog, 'stake').click()
  await expect(byTest(page, 'confirm-stake')).toContainText('Stake this thought?')
  await page.goBack()
  await expect(byTest(page, 'confirm-stake')).toHaveCount(0)
  await expect(byTest(dialog, 'thought')).toHaveValue(text)
  expect(await listOnNode(page, text)).toHaveLength(0)

  await byTest(dialog, 'stake').click()
  await byTest(page, 'confirm-stake-ok').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)
  await expect(byTest(card(page, text), 'tier')).toBeVisible()
  expect(await listOnNode(page, text)).toHaveLength(1)
})

test('a question has verity disabled and stakes with verity 0.5', async ({ page }) => {
  await login(page)
  const dialog = await openCompose(page)
  const verity = byTest(dialog, 'verity')
  await expect(verity).not.toHaveAttribute('aria-disabled', 'true')

  await pick(dialog, 'type', 'Question')
  await expect(verity).toHaveAttribute('aria-disabled', 'true')

  const text = unique('Is this E2E question answerable')
  await byTest(dialog, 'thought').fill(`${text}?`)
  await byTest(dialog, 'stake').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)

  const [entry] = await listOnNode(page, text)
  expect(entry.type).toBe('question')
  expect(entry.verity).toBe(0.5)
})

test('a two-sentence thought shows Rhizome\'s message inline and is not queued', async ({ page }) => {
  await login(page)
  const text = unique('E2E first claim')
  const dialog = await stakeThought(page, `${text}. Then a second claim follows.`)

  await expect(dialog.getByRole('alert').filter({ hasText: 'Please split this into separate stakes' })).toBeVisible()
  await expect(page).toHaveURL(/\/#compose$/)
  await expect(dialog).toBeVisible()
  await expect(byTest(page, 'outbox-badge')).toHaveCount(0)
  expect(await listOnNode(page, text)).toHaveLength(0)
})

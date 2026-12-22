import { expect, test } from '@playwright/test'
import { byTest, login, node, openCompose, stakeViaApi, unique } from '../helpers.js'

test('attaches a reference by id and opens it from the card', async ({ page }) => {
  await login(page)
  const target = unique('E2E reference target')
  const referenced = await stakeViaApi(page, { thought: target })

  const dialog = await openCompose(page)
  await byTest(dialog, 'reference-picker-open').click()
  await byTest(dialog, 'reference-input').fill(String(referenced.id))
  await byTest(dialog, 'reference-add').click()
  await expect(byTest(dialog, 'reference')).toContainText(target)

  const text = unique('E2E thought with a reference')
  await byTest(dialog, 'thought').fill(text)
  await byTest(dialog, 'stake').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)
  await expect(dialog).toHaveCount(0)

  await byTest(page, 'q').fill(text)
  await page.locator('[data-test="open"]', { hasText: text }).click()
  // The feed's card cites it too: wait for the thread before tapping the thread's.
  await expect(page).toHaveURL(/\/t\//)
  const reference = byTest(page, 'reference')
  await expect(reference).toHaveText(target)

  // A tap unfolds it in place; its open button goes to it.
  await reference.click()
  await expect(reference).toHaveAttribute('aria-expanded', 'true')
  await expect(page).not.toHaveURL(new RegExp(`/t/${referenced.id}$`))
  await byTest(reference, 'reference-open').click()
  await expect(page).toHaveURL(new RegExp(`/t/${referenced.id}$`))
  await expect(page.locator('[data-test="node"][aria-current="true"]')).toContainText(target)
})

test('Back from a referenced thought returns to the same place in the thread', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 720 })
  await login(page)
  const tag = unique('E2E thread place')
  const elsewhere = await stakeViaApi(page, { thought: `${tag} referenced elsewhere` })
  const root = await stakeViaApi(page, { thought: `${tag} root` })
  let parent = root
  const replies = []
  for (let i = 0; i < 8; i++) {
    parent = await stakeViaApi(page, { thought: `${tag} reply ${i}`, reply_to: parent.id, ...(i === 5 ? { references: [elsewhere.id] } : {}) })
    replies.push(parent)
  }
  await page.goto(`${node().appUrl}/t/${root.id}`)
  await expect(page.locator('[data-node-id]')).toHaveCount(9)
  const citing = page.locator(`[data-node-id="${replies[5].id}"]`)
  await expect(citing.locator('[data-test="references"]')).toBeVisible()
  // With the wheel first, as a reader does: the rest of the thread may still be
  // loading, and must not scroll back up to its first thought.
  await page.mouse.move(210, 400)
  await page.mouse.wheel(0, 40)
  await citing.scrollIntoViewIfNeeded()
  const topOfThread = () => page.evaluate(() => {
    const bar = document.querySelector('[data-test="thread-bar"]').getBoundingClientRect().bottom
    const el = [...document.querySelectorAll('[data-node-id]')].find((n) => n.getBoundingClientRect().top >= bar - 1)
    return { id: el.dataset.nodeId, offset: Math.round(el.getBoundingClientRect().top - bar) }
  })
  // The wheel's own scroll has settled.
  await page.waitForTimeout(400)
  const before = await topOfThread()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200)

  await citing.locator('[data-test="reference-open"]').first().click()
  await expect(page).toHaveURL(new RegExp(`/t/${elsewhere.id}`))
  await expect(page.locator('[data-node-id]')).toHaveCount(1)
  await page.goBack()
  await expect(page.locator('[data-node-id]')).toHaveCount(9)
  await expect.poll(topOfThread).toEqual(before)
})


import { expect, test } from '@playwright/test'
import { login, node, stakeViaApi, unique } from '../helpers.js'

// A thread of `count` replies, each under the one before, long enough to scroll.
async function longThread (page, count) {
  const root = await stakeViaApi(page, { thought: unique('Thread root') })
  const replies = []
  let parent = root
  for (let n = 0; n < count; n++) {
    parent = await stakeViaApi(page, { thought: unique(`Reply ${n} adds one long claim that takes a few lines on a card of the thread`), reply_to: parent.id })
    replies.push(parent)
  }
  return { root, replies }
}

const inView = (page, locator) => locator.evaluate((el) => {
  const rect = el.getBoundingClientRect()
  const bar = document.querySelector('[data-test="thread-bar"]')?.getBoundingClientRect().bottom ?? 0
  return rect.top >= bar && rect.top < window.innerHeight
})

test('opening a thread at a thought far down scrolls it into view, outlined', async ({ page }) => {
  await login(page, 'admin')
  const { replies } = await longThread(page, 12)
  const deep = replies[10]
  await page.goto(`${node().appUrl}/t/${deep.id}`)
  const focused = page.locator(`[data-node-id="${deep.id}"]`)
  await expect(focused).toHaveAttribute('aria-current', 'true')
  await expect.poll(() => inView(page, focused)).toBe(true)
})

test('a vote opens its thread at the thought voted on', async ({ page }) => {
  await login(page, 'admin')
  const { replies } = await longThread(page, 12)
  const voted = replies[9]
  const vote = await stakeViaApi(page, { thought: voted.thought, type: voted.type, reply_to: voted.id, assessment_of: voted.id, verity: 0.9, valence: 0.5 })
  await page.goto(`${node().appUrl}/t/${vote.id}`)
  const focused = page.locator(`[data-node-id="${voted.id}"]`)
  await expect(focused).toHaveAttribute('aria-current', 'true')
  await expect(page.locator(`[data-node-id="${vote.id}"]`)).toHaveCount(0)
  await expect.poll(() => inView(page, focused)).toBe(true)
})

import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

// The service worker would make the requests itself, past the peers simulated here.
test.use({ serviceWorkers: 'block' })

test("the feed shows connected nodes' thoughts among this one's, or this node's alone", async ({ page }) => {
  await login(page)
  const mine = unique('E2E from here')
  const theirs = unique('E2E from afar')
  await stakeViaApi(page, { thought: mine, tier: 'local' })
  await page.route('**/api/rhizome/v1/peers', (route) => route.fulfill({
    json: { peers: [{ node_id: 'rhizome:far', name: 'Far node' }, { node_id: 'rhizome:off', name: 'Sleeping node' }] }
  }))
  await page.route('**/api/rhizome/v1/peers/*/search?*', (route) => route.request().url().includes('off')
    ? route.fulfill({ status: 502, json: { error: 'unreachable' } })
    : route.fulfill({
      json: {
        entries: [{
          stake_id: 'fourthought:stake:far:1', origin_node_id: 'rhizome:far', thought: theirs, type: 'statement', tier: 'global',
          username: 'Far speaker', speaker_id: 'fourthought:speaker:far', timestamp: new Date(Date.now() + 1000).toISOString(), references: []
        }],
        next_cursor: null
      }
    }))
  await page.goto(node().appUrl)
  const cards = page.locator('.thought-card')
  await expect(cards.nth(0)).toContainText(theirs)
  await expect(cards.nth(0)).toContainText('Far node')
  await expect(cards.nth(1)).toContainText(mine)
  await expect(byTest(page, 'missing')).toContainText('Sleeping node')
  if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/everyone.png` })

  await byTest(page, 'source').click()
  await page.locator('[data-test="source-option"]', { hasText: 'This node' }).click()
  await expect(page).toHaveURL(/source=node/)
  await expect(cards.nth(0)).toContainText(mine)
  await expect(page.getByText(theirs)).toHaveCount(0)
  await expect(byTest(page, 'missing')).toHaveCount(0)
})

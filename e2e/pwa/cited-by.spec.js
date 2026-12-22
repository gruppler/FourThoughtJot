import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test.use({ viewport: { width: 390, height: 760 } })

test('a thread lists the thoughts that refer to its thought, and opens one', async ({ page }) => {
  await login(page, 'member')
  const cited = await stakeViaApi(page, { thought: unique('The bridge needs new railings'), type: 'statement', domain: 'cognicism', tier: 'local' })
  const citing = await stakeViaApi(page, { thought: unique('Railings went up this week'), type: 'reflection', domain: 'cognicism', tier: 'local', references: [cited.id] })
  await page.goto(`${node().appUrl}/t/${cited.id}`)
  const section = byTest(page, 'cited-by')
  await expect(section).toContainText('Referred to by')
  await expect(section).toContainText(citing.thought)
  await page.screenshot({ path: '/tmp/claude-1000/s/931531158900/scratchpad/cited-by.png' })
  await byTest(section, 'reference-open').click()
  await expect(page).toHaveURL(new RegExp(`/t/${citing.id}$`))
})

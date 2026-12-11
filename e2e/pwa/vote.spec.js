import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('a vote raises the aggregate count and persists after reload', async ({ page, browser }) => {
  await login(page)
  const text = unique('E2E vote target')
  const entry = await stakeViaApi(page, { thought: text })

  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(text)
  await byTest(page.locator('.thought-card', { hasText: text }), 'vote').click()
  await expect(page).toHaveURL(new RegExp(`/t/${entry.id}\\?vote=1$`))

  const aggregate = byTest(page, 'aggregate')
  await expect(aggregate).toHaveCount(0)
  // Moves valence off its default so the stored vote is recognisable.
  const valence = byTest(page.locator('.vote-panel'), 'valence')
  await valence.focus()
  for (let i = 0; i < 5; i++) await valence.press('ArrowRight')
  await byTest(page, 'cast').click()
  await expect(aggregate).toContainText('1 vote')
  await expect(aggregate).toContainText('+0.05')

  await page.reload()
  await expect(aggregate).toContainText('1 vote')
  await expect(aggregate).toContainText('+0.05')

  const admin = await browser.newContext()
  const adminPage = await admin.newPage()
  await login(adminPage, 'admin')
  const { csrf_token: csrf } = await (await adminPage.request.get(`${node().appUrl}/api/account`)).json()
  const vote = await adminPage.request.post(`${node().appUrl}/api/fourthought/vote`, {
    headers: { 'X-Rhizome-CSRF': csrf },
    data: { id: entry.id, verity: 0.5, valence: 0.05 }
  })
  expect(vote.status(), await vote.text()).toBeLessThan(400)
  await admin.close()

  await page.reload()
  await expect(aggregate).toContainText('2 votes')
})

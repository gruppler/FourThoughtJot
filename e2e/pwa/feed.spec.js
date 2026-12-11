import { expect, test } from '@playwright/test'
import { byTest, card, login, node, stakeViaApi, unique } from '../helpers.js'

/** Chooses `option` in the feed filter select labelled `label`. */
async function choose (page, label, option) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function search (page, text) {
  await byTest(page, 'q').fill(text)
}

const cards = (page) => page.locator('.thought-card')

test('search narrows the feed to matching thoughts', async ({ page }) => {
  await login(page)
  const tag = unique('E2E search')
  const match = `${tag} needle`
  await stakeViaApi(page, { thought: match })
  await stakeViaApi(page, { thought: unique('E2E search other') })

  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(cards(page)).toHaveCount(1)
  await expect(card(page, match)).toBeVisible()
})

test('the type filter shows only that type', async ({ page }) => {
  await login(page)
  const tag = unique('E2E type filter')
  await stakeViaApi(page, { thought: `${tag} statement` })
  await stakeViaApi(page, { thought: `${tag} question?`, type: 'question' })

  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(cards(page)).toHaveCount(2)
  await choose(page, 'Type', 'Question')
  await expect(cards(page)).toHaveCount(1)
  await expect(card(page, `${tag} question?`)).toBeVisible()
})

test('the mine source shows only my thoughts', async ({ page, browser }) => {
  const tag = unique('E2E mine')
  const admin = await browser.newContext()
  const adminPage = await admin.newPage()
  await login(adminPage, 'admin')
  await stakeViaApi(adminPage, { thought: `${tag} by admin` })
  await admin.close()

  await login(page)
  await stakeViaApi(page, { thought: `${tag} by member` })

  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(cards(page)).toHaveCount(2)
  await choose(page, 'Source', 'Mine')
  await expect(cards(page)).toHaveCount(1)
  await expect(card(page, `${tag} by member`)).toBeVisible()
})

test('load more appends the next page', async ({ page }) => {
  await login(page)
  const tag = unique('E2E paging')
  // One more than Rhizome's default page of 100.
  for (let i = 0; i < 101; i++) await stakeViaApi(page, { thought: `${tag} item ${i}` })

  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(cards(page)).toHaveCount(100)
  await byTest(page, 'load-more').click()
  await expect(cards(page)).toHaveCount(101)
  await expect(card(page, `${tag} item 0`)).toBeVisible()
})

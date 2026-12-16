import { expect, test } from '@playwright/test'
import { byTest, card, login, node, stakeViaApi, unique } from '../helpers.js'

/** Chooses `option` in the menu of the feed filter labelled `label`. */
async function choose (page, label, option) {
  await byTest(byTest(page, 'filters-bar'), label.toLowerCase()).click()
  await page.locator(`[data-test="${label.toLowerCase()}-option"]`).filter({ hasText: new RegExp(`^${option}$`) }).click()
}

/** The thought at the top of the view, under the filter bar, and how far below the bar it starts. */
const topOfView = (page) => page.evaluate(() => {
  const bar = document.querySelector('[data-test="filters-bar"]').getBoundingClientRect().bottom
  const el = [...document.querySelectorAll('[data-entry-id]')].find((item) => item.getBoundingClientRect().bottom > bar)
  return { id: el.dataset.entryId, offset: Math.round(el.getBoundingClientRect().top - bar) }
})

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

test('the next page loads near the end, and a return to a thought on it loads it again', async ({ page }) => {
  await login(page)
  const tag = unique('E2E paging')
  // Past Rhizome's default page of 100, so the view's bottom shows page 2.
  for (let i = 0; i < 106; i++) await stakeViaApi(page, { thought: `${tag} item ${i}` })

  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(page).toHaveURL(/\?q=/)
  await expect(cards(page)).toHaveCount(100)
  // The next page loads by itself as the end of the list comes into view.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(cards(page)).toHaveCount(106)
  await expect(card(page, `${tag} item 0`)).toBeVisible()
  // At the end of the list, then a little above it: right at the bottom, the
  // last page's Load more row coming and going would move where the page can scroll to.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(byTest(page, 'load-more')).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight - window.innerHeight - 400))
  const before = await topOfView(page)

  // Other filters, a new thought, then the earlier filters again: page 1 alone
  // no longer reaches that thought.
  await choose(page, 'Type', 'Question')
  await expect(page).toHaveURL(/type=question/)
  await stakeViaApi(page, { thought: `${tag} newer` })
  await choose(page, 'Type', 'All types')
  await expect(page).not.toHaveURL(/type=/)
  await expect(card(page, `${tag} newer`)).toHaveCount(1)
  await expect.poll(() => topOfView(page)).toEqual(before)
})

test('a speaker name filters the feed in the URL, and Back returns to the feed before it', async ({ page, browser }) => {
  const tag = unique('E2E speaker')
  const admin = await browser.newContext()
  const adminPage = await admin.newPage()
  await login(adminPage, 'admin')
  await stakeViaApi(adminPage, { thought: `${tag} from the admin` })
  await admin.close()

  await login(page)
  await stakeViaApi(page, { thought: `${tag} from the member` })
  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(page).toHaveURL(/\?q=/)
  const adminCard = card(page, `${tag} from the admin`)
  await expect(adminCard).toBeVisible()
  await expect(card(page, `${tag} from the member`)).toBeVisible()

  await byTest(adminCard, 'speaker').click()
  await expect(page).toHaveURL(/[?&]speaker=/)
  await expect(byTest(page, 'speaker-filter')).toBeVisible()
  await expect(card(page, `${tag} from the admin`)).toBeVisible()
  await expect(card(page, `${tag} from the member`)).toHaveCount(0)

  await page.goBack()
  await expect(page).toHaveURL(/\?q=/)
  await expect(byTest(page, 'speaker-filter')).toHaveCount(0)
  await expect(card(page, `${tag} from the member`)).toBeVisible()
  await expect(card(page, `${tag} from the admin`)).toBeVisible()

  await page.goForward()
  await expect(byTest(page, 'speaker-filter')).toBeVisible()
  await expect(card(page, `${tag} from the member`)).toHaveCount(0)
})

for (const width of [1280, 390]) {
  test(`the search and filters stay just under the header while the feed scrolls (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await login(page)
    for (let i = 0; i < 8; i++) await stakeViaApi(page, { thought: unique(`E2E sticky filler ${i}`) })
    await page.goto(node().appUrl)
    await expect(cards(page).nth(7)).toBeVisible()
    await page.mouse.wheel(0, 1500)
    await page.waitForTimeout(300)
    const header = await page.locator('.q-header').boundingBox()
    const bar = await byTest(page, 'filters-bar').boundingBox()
    await expect(byTest(page, 'filters-bar')).toHaveCSS('box-shadow', /rgba/)
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200)
    expect(Math.abs(bar.y - (header.y + header.height))).toBeLessThanOrEqual(1)
    await expect(byTest(page, 'q')).toBeInViewport()
    if (process.env.JOT_E2E_SHOT) await page.screenshot({ path: process.env.JOT_E2E_SHOT.replace(/\.png$/, `-sticky-${width}.png`) })
  })
}

test('returning to the feed puts back the thought that was at the top, even after a new one appears', async ({ page }) => {
  await login(page)
  const tag = unique('E2E place')
  for (let i = 0; i < 30; i++) await stakeViaApi(page, { thought: `${tag} item ${i}` })
  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(page).toHaveURL(/\?q=/)
  await expect(cards(page)).toHaveCount(30)
  await page.evaluate(() => window.scrollTo(0, 2500))
  const before = await topOfView(page)

  // Away to a thread and back: the same thought, the same distance under the bar.
  // A card lower in the view, fully clear of the bar, so the click itself scrolls nothing.
  await page.locator(`[data-entry-id="${Number(before.id) - 2}"] .thought-card__body`).click({ position: { x: 40, y: 50 } })
  await expect(page).toHaveURL(/\/t\//)
  await page.goBack()
  await expect(cards(page)).toHaveCount(30)
  await expect.poll(() => topOfView(page)).toEqual(before)

  // Other filters, a new thought above, then the earlier filters again: the list
  // reloads with it, and the place holds.
  await choose(page, 'Type', 'Question')
  await expect(page).toHaveURL(/type=question/)
  await stakeViaApi(page, { thought: `${tag} newer` })
  await choose(page, 'Type', 'All types')
  await expect(page).not.toHaveURL(/type=/)
  await expect(cards(page)).toHaveCount(31)
  await expect.poll(() => topOfView(page)).toEqual(before)
})

test('a reader at the top stays at the top to see new thoughts', async ({ page }) => {
  await login(page)
  const tag = unique('E2E top')
  for (let i = 0; i < 12; i++) await stakeViaApi(page, { thought: `${tag} item ${i}` })
  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(cards(page)).toHaveCount(12)
  await choose(page, 'Type', 'Question')
  await expect(page).toHaveURL(/type=question/)
  await stakeViaApi(page, { thought: `${tag} newest` })
  await choose(page, 'Type', 'All types')
  await expect(cards(page)).toHaveCount(13)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await expect(cards(page).first()).toContainText(`${tag} newest`)
})

test('a vote form open above the thought left for does not shift the place on return', async ({ page }) => {
  await login(page)
  const tag = unique('E2E open form')
  for (let i = 0; i < 20; i++) await stakeViaApi(page, { thought: `${tag} item ${i}` })
  await page.goto(node().appUrl)
  await search(page, tag)
  await expect(cards(page)).toHaveCount(20)
  const items = page.locator('[data-entry-id]')
  const opened = items.nth(4)
  await opened.locator('[data-test="vote"]').click()
  await expect(opened.locator('.vote-panel')).toBeVisible()
  // Until the form has finished sliding open.
  let height = 0
  await expect.poll(async () => {
    const now = (await opened.boundingBox()).height
    const settled = now === height
    height = now
    return settled
  }, { intervals: [150] }).toBe(true)
  // The opened thought's top under the bar, its form still in view, the next thought below it.
  await page.evaluate((id) => {
    const bar = document.querySelector('[data-test="filters-bar"]').getBoundingClientRect().bottom
    const el = document.querySelector(`[data-entry-id="${id}"]`)
    window.scrollBy(0, el.getBoundingClientRect().top - bar + 60)
  }, await opened.getAttribute('data-entry-id'))
  const next = items.nth(5)
  const nextId = await next.getAttribute('data-entry-id')
  const placeOf = () => page.evaluate((id) => {
    const bar = document.querySelector('[data-test="filters-bar"]').getBoundingClientRect().bottom
    return Math.round(document.querySelector(`[data-entry-id="${id}"]`).getBoundingClientRect().top - bar)
  }, nextId)
  const before = await placeOf()
  expect(before).toBeGreaterThan(0)
  await next.locator('.thought-card__body').click({ position: { x: 40, y: 30 } })
  await expect(page).toHaveURL(/\/t\//)
  await page.goBack()
  await expect(cards(page)).toHaveCount(20)
  await expect(page.locator('.vote-panel')).toHaveCount(0)
  await expect.poll(placeOf).toBe(before)
})


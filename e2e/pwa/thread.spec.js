import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('the member replies to the admin\'s thought and the thread nests it', async ({ page, browser }) => {
  const root = unique('E2E admin root thought')
  const admin = await browser.newContext()
  const adminPage = await admin.newPage()
  await login(adminPage, 'admin')
  const entry = await stakeViaApi(adminPage, { thought: root })
  await admin.close()

  await login(page)
  await page.goto(node().appUrl)
  await byTest(page, 'q').fill(root)
  await page.locator('[data-test="open"]', { hasText: root }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${entry.id}$`))

  const rootNode = page.locator('[data-test="node"][data-depth="0"]').filter({ hasText: root })
  await byTest(rootNode, 'reply').first().click()
  const composer = byTest(page, 'reply-composer')
  const reply = unique('E2E member reply')
  await byTest(composer, 'thought').fill(reply)
  await byTest(composer, 'stake').click()

  const nested = page.locator('[data-test="node"][data-depth="1"]')
  await expect(nested).toContainText(reply)

  await page.reload()
  await expect(page.locator('[data-test="node"][data-depth="0"]')).toContainText(root)
  await expect(page.locator('[data-test="node"][data-depth="1"]')).toContainText(reply)
})

// With statement selected (the default), a focused question is framed in the
// question's ink on the light theme and in its type colour on the dark one.
for (const [scheme, frame] of [['light', 'rgb(69, 39, 160)'], ['dark', 'rgb(126, 87, 194)']]) {
  test(`the focused question is framed in its own type, not the app's, on the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await login(page)
    const root = await stakeViaApi(page, { thought: unique('E2E focus root') })
    const question = await stakeViaApi(page, { type: 'question', thought: unique('E2E focus question'), reply_to: root.id })

    await page.goto(`${node().appUrl}/t/${question.id}`)
    const focused = page.locator('.thread-tree__node--focus .thought-card')
    await expect(focused).toBeVisible()
    const primary = await page.locator('.q-header').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(primary).toBe('rgb(156, 204, 101)')
    const style = await focused.evaluate((el) => {
      const s = getComputedStyle(el)
      return { outline: `${s.outlineColor} ${s.outlineWidth} ${s.outlineStyle}`, edge: s.borderLeftColor }
    })
    expect(style.outline).toBe(`${frame} 2px solid`)
    expect(style.outline).not.toContain(primary)
    expect(style.edge).toBe('rgb(126, 87, 194)')
  })
}

for (const [width, scheme] of [[390, 'light'], [1280, 'dark']]) {
  test(`replies keep the full width however deep, and a branch leads back to what it answers, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme: scheme })
    await login(page)
    const said = unique('E2E column root')
    const root = await stakeViaApi(page, { thought: said })
    let last = root
    for (let n = 1; n <= 8; n++) last = await stakeViaApi(page, { thought: `Step ${n}, answering the one before it.`, reply_to: last.id })
    const branch = await stakeViaApi(page, { type: 'question', thought: 'What about the first one?', reply_to: root.id })
    await stakeViaApi(page, { thought: 'An answer to the question.', reply_to: branch.id })

    await page.goto(`${node().appUrl}/t/${root.id}`)
    const cards = page.locator('.thread-page [data-test="node"] .thought-card')
    await expect(cards).toHaveCount(11)
    const sides = await cards.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.left)} ${Math.round(r.right)}` }))
    expect(new Set(sides).size).toBe(1)
    await expect(page.locator('.thread-tree__node--joined')).toHaveCount(9)
    // The line fills the space between the two cards it joins.
    const spaces = await page.locator('.thread-tree__node--joined').evaluateAll((els) => els.map((el) => {
      const above = el.previousElementSibling.querySelector('.thought-card').getBoundingClientRect().bottom
      return [Math.round(el.querySelector('.thought-card').getBoundingClientRect().top - above), parseFloat(getComputedStyle(el, '::before').height)]
    }))
    for (const [space, line] of spaces) expect(space).toBe(line)
    const shot = async (name) => { if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/thread-${name}-${width}.png` }) }
    await shot('top')

    const strip = byTest(page, 'answers')
    await expect(strip).toHaveCount(1)
    await expect(strip).toContainText(said)
    await strip.scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await shot('branch')
    await strip.click()
    const first = page.locator('[data-test="node"][data-depth="0"]')
    await expect(first).toHaveClass(/thread-tree__node--shown/)
    await expect(first.locator('.thought-card')).toBeInViewport({ ratio: 1 })
    await expect(page).toHaveURL(new RegExp(`/t/${root.id}$`))
    await expect(first).not.toHaveClass(/thread-tree__node--shown/)
  })
}

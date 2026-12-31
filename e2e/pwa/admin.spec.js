import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

test('an administrator reaches Node from the nav, and Network from the side list', async ({ page }) => {
  await login(page, 'admin')
  // The side rail's entry (icons only on a wide screen) opens Node.
  await page.locator('a[href="/admin"]').first().click()
  await expect(page).toHaveURL(/\/admin\/node$/)
  // What the node's own settings say.
  const manifest = await (await page.request.get(`${node().appUrl}/.well-known/rhizome`)).json()
  await expect(byTest(page, 'admin-node-name')).toHaveValue(manifest.name)
  await expect(byTest(page, 'admin-iris-name')).toHaveValue(manifest.iris_name || 'Iris')
  await expect(byTest(page, 'admin-nav').locator('[aria-current="page"]')).toContainText('Node')
  await expect(byTest(page, 'admin-error')).toHaveCount(0)

  await byTest(page, 'admin-nav').locator('a[href="/admin/network"]').click()
  await expect(page).toHaveURL(/\/admin\/network$/)
  await expect(byTest(page, 'admin-sharing')).toBeVisible()
  await expect(byTest(page, 'admin-requests').or(byTest(page, 'admin-requests-empty')).first()).toBeVisible()
  await expect(byTest(page, 'admin-peers')).toBeVisible()
  await expect(byTest(page, 'admin-error')).toHaveCount(0)
})

test('the side list stays below the header as the page scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 420 })
  await login(page, 'admin')
  await page.goto(`${node().appUrl}/admin/network`)
  await expect(byTest(page, 'admin-peers')).toBeVisible()
  await page.mouse.move(700, 300)
  await page.mouse.wheel(0, 300)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)
  const header = await page.locator('.q-header').boundingBox()
  const nav = await byTest(page, 'admin-nav').boundingBox()
  expect(nav.y).toBeGreaterThanOrEqual(header.y + header.height)
  if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/admin-nav.png` })
})

test('a member has no Admin tab, and is sent from the page to the feed', async ({ page }) => {
  await login(page)
  await expect(page.locator('a[href="/admin"]')).toHaveCount(0)
  await page.goto(`${node().appUrl}/admin`)
  await expect(page).toHaveURL(new RegExp(`${node().appUrl}/?$`))
})

// Each admin page by its path, and the heading it opens under.
const PAGES = [
  ['node', 'Node'],
  ['network', 'Network'],
  ['approvals', 'Approvals'],
  ['people', 'People'],
  ['iris', null], // Iris goes by the node's name for it.
  ['usage', 'Usage']
]

async function irisName (page) {
  const manifest = await (await page.request.get(`${node().appUrl}/.well-known/rhizome`)).json()
  return manifest.iris_name || 'Iris'
}

test('an administrator moves between the admin pages from the side list', async ({ page }) => {
  await login(page, 'admin')
  const iris = await irisName(page)
  await page.goto(`${node().appUrl}/admin`)
  await expect(page).toHaveURL(/\/admin\/node$/)
  const nav = byTest(page, 'admin-nav')
  for (const [name, label] of PAGES) {
    const heading = label ?? iris
    await nav.locator(`a[href="/admin/${name}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/admin/${name}$`))
    await expect(byTest(page, 'admin-heading')).toHaveText(heading)
    await expect(nav.locator('[aria-current="page"]')).toContainText(heading)
    // A wide screen has the side list, so no way back is needed.
    await expect(byTest(page, 'admin-back')).toHaveCount(0)
    await expect(byTest(page, 'admin-error')).toHaveCount(0)
  }
})

test('on a phone, Admin is a list, and each page goes back to it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 })
  await login(page, 'admin')
  const iris = await irisName(page)
  await page.goto(`${node().appUrl}/admin`)
  const list = byTest(page, 'admin-list')
  await expect(list).toBeVisible()
  await expect(byTest(page, 'admin-nav')).toHaveCount(0)
  for (const [name, label] of PAGES) {
    const heading = label ?? iris
    await list.locator(`a[href="/admin/${name}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/admin/${name}$`))
    await expect(byTest(page, 'admin-heading')).toHaveText(heading)
    await expect(list).toHaveCount(0)
    await byTest(page, 'admin-back').click()
    await expect(page).toHaveURL(/\/admin$/)
    await expect(list).toBeVisible()
  }
})

test.describe('with model calls on the node', () => {
  // A request the service worker makes would not reach `page.route`.
  test.use({ serviceWorkers: 'block' })

  // The side list appears at 600px, so the page is narrowest just past it.
  test('recent calls fit their card at any width, with the headers staying in view', async ({ page }) => {
    await login(page, 'admin')
    const at = (hours) => new Date(Date.now() - hours * 3600_000).toISOString().replace('Z', '')
    await page.route('**/api/cost*', (route) => route.fulfill({
      json: {
        total: 12.5,
        total_calls: 50,
        today: 1,
        budget: 10,
        by_module: [{ module: 'fourthought', calls: 50, cost: 12.5 }],
        by_model: [],
        daily_totals: [],
        recent: Array.from({ length: 50 }, (_, i) => ({
          timestamp: at(i * 9),
          module: i % 2 ? 'fourthought' : 'cognicist',
          model: ['qwen4-q3:latest', 'claude-haiku-4-5-20251001'][i % 2],
          input_tokens: 15932 - i,
          output_tokens: 1389,
          cost: i % 2 ? 12.34 : 0.004,
          speaker_name: ['Alexandria Montgomery', null, 'Sam'][i % 3]
        }))
      }
    }))
    await page.goto(`${node().appUrl}/admin/usage`)
    const scroller = byTest(page, 'admin-usage-calls').locator('.q-table__middle')
    for (const width of [360, 390, 600, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(scroller).toBeVisible()
      const size = await scroller.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
      expect(size.scroll, `at ${width}px`).toBeLessThanOrEqual(size.client)
      const costLines = await scroller.locator('tbody td:last-child').evaluateAll((cells) => cells.map((cell) => {
        const text = document.createRange()
        text.selectNodeContents(cell)
        return new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size
      }))
      expect(Math.max(...costLines), `lines in a cost at ${width}px`).toBe(1)
      if (process.env.JOT_E2E_SHOTS) await byTest(page, 'admin-usage-calls').screenshot({ path: `${process.env.JOT_E2E_SHOTS}/usage-who-${width}.png` })
    }
    await scroller.evaluate((el) => { el.scrollTop = 300 })
    const top = (locator) => locator.evaluate((el) => el.getBoundingClientRect().top)
    expect(Math.abs(await top(scroller.locator('th').first()) - await top(scroller))).toBeLessThan(2)
  })
})

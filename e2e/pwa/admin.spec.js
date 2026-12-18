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
  await page.screenshot({ path: '/tmp/claude-1000/s/931531158900/scratchpad/admin-node.png', fullPage: true })

  await byTest(page, 'admin-nav').locator('a[href="/admin/network"]').click()
  await expect(page).toHaveURL(/\/admin\/network$/)
  await expect(byTest(page, 'admin-sharing')).toBeVisible()
  await expect(byTest(page, 'admin-requests').or(byTest(page, 'admin-requests-empty')).first()).toBeVisible()
  await expect(byTest(page, 'admin-peers')).toBeVisible()
  await expect(byTest(page, 'admin-error')).toHaveCount(0)
  await page.screenshot({ path: '/tmp/claude-1000/s/931531158900/scratchpad/admin-network.png', fullPage: true })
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

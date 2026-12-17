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

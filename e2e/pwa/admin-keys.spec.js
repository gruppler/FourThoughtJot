import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

test('an administrator gives the node an API key, which it never shows again', async ({ page }) => {
  await login(page, 'admin')
  const settings = async () => (await page.request.get(`${node().appUrl}/api/inference/settings`)).text()
  test.skip(!(await settings()).includes('"api_keys"'), 'this node takes API keys only from its environment')
  await page.goto(`${node().appUrl}/admin/models`)
  await byTest(page, 'admin-models-mode-api').click()
  const row = byTest(page, 'admin-key-openai')
  await expect(byTest(row, 'admin-key-state')).toHaveText('No key')

  const key = 'sk-e2e-fictional-0123456789-wxyz'
  await byTest(row, 'admin-key-edit').click()
  await expect(byTest(row, 'admin-key-insecure')).toHaveCount(0)
  await byTest(row, 'admin-key-input').fill(key)
  if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/admin-keys-form.png` })
  await byTest(row, 'admin-key-save').click()
  await expect(byTest(row, 'admin-key-state')).toHaveText('Saved, ends in wxyz')
  expect(await settings()).not.toContain(key)
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/admin-keys-${width}.png` })
  }

  await page.reload()
  await byTest(page, 'admin-models-mode-api').click()
  await byTest(row, 'admin-key-remove').click()
  await byTest(page, 'admin-key-remove-yes').click()
  await expect(byTest(row, 'admin-key-state')).toHaveText('No key')
})

import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

test('login, reload keeps the session, logout', async ({ page }) => {
  const member = await login(page)
  await expect(page).toHaveURL(`${node().appUrl}/`)

  await page.reload()
  await expect(byTest(page, 'account')).toBeVisible()
  await byTest(page, 'account').click()
  await expect(byTest(page, 'account-name')).toHaveText(member.login)

  await byTest(page, 'menu-logout').click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(byTest(page, 'notice')).toHaveCount(0)

  await page.goto(node().appUrl)
  await expect(page).toHaveURL(/\/login\?next=/)
})

test('a wrong password shows an error and stays on login', async ({ page }) => {
  const { appUrl, member } = node()
  await page.goto(`${appUrl}/login`)
  await expect(page.getByText('FourThought Jot')).toBeVisible()
  await page.locator('input[name="login_name"]').fill(member.login)
  await page.locator('input[name="password"]').fill('not-the-password')
  await page.getByRole('button', { name: 'Log In' }).click()
  await expect(page.getByRole('alert')).not.toBeEmpty()
  await expect(page).toHaveURL(/\/login$/)
})

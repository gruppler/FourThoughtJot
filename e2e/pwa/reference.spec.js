import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('attaches a reference by id and opens it from the card', async ({ page }) => {
  await login(page)
  const target = unique('E2E reference target')
  const referenced = await stakeViaApi(page, { thought: target })

  await page.goto(`${node().appUrl}/compose`)
  await byTest(page, 'reference-input').fill(String(referenced.id))
  await byTest(page, 'reference-add').click()
  await expect(byTest(page, 'reference')).toContainText(target)

  const text = unique('E2E thought with a reference')
  await byTest(page, 'thought').fill(text)
  await byTest(page, 'stake').click()
  await expect(page).toHaveURL(`${node().appUrl}/`)

  await byTest(page, 'q').fill(text)
  await page.locator('[data-test="open"]', { hasText: text }).click()
  const reference = byTest(page, 'reference')
  await expect(reference).toHaveText(target)

  await reference.click()
  await expect(page).toHaveURL(new RegExp(`/t/${referenced.id}$`))
  await expect(page.locator('[data-test="node"][aria-current="true"]')).toContainText(target)
})

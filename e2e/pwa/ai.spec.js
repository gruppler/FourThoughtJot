import { expect, test } from '@playwright/test'
import { byTest, login, node, pick, unique } from '../helpers.js'

const hasModelKey = Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY)

/** The composer's pressed type and its verity and valence slider values. */
async function controls (page) {
  return {
    type: await byTest(page, 'type').locator('[aria-pressed="true"]').innerText(),
    verity: await byTest(page, 'verity').getAttribute('aria-valuenow'),
    valence: await byTest(page, 'valence').getAttribute('aria-valuenow')
  }
}

test.describe('Iris', () => {
  test.skip(!hasModelKey, 'needs OPENAI_API_KEY or ANTHROPIC_API_KEY')

  test('suggest fills the draft without an error', async ({ page }) => {
    await login(page, 'admin')
    await page.goto(`${node().appUrl}/compose`)
    await byTest(page, 'thought').fill(unique('Regular walking improves long-term health'))
    const before = await controls(page)
    const answer = page.waitForResponse((response) => response.url().includes('/api/fourthought/suggest'))
    await byTest(page, 'suggest').click()
    const response = await answer
    expect(response.status(), await response.text()).toBeLessThan(400)
    const suggestion = await response.json()
    // The draft is patched once the request settles, which also ends the button's loading spinner.
    await expect(byTest(page, 'suggest').locator('.q-spinner')).toHaveCount(0)
    await expect(byTest(page, 'form-error')).toHaveCount(0)

    const typeLabel = suggestion.type[0].toUpperCase() + suggestion.type.slice(1)
    await expect(byTest(page, 'type').getByRole('button', { name: typeLabel })).toHaveAttribute('aria-pressed', 'true')
    if (suggestion.type !== 'question' && Number.isFinite(suggestion.verity)) {
      await expect(byTest(page, 'verity')).toHaveAttribute('aria-valuenow', String(suggestion.verity))
    }
    if (Number.isFinite(suggestion.valence)) {
      await expect(byTest(page, 'valence')).toHaveAttribute('aria-valuenow', String(suggestion.valence))
    }

    // A suggestion that matches the defaults changes no control; its receipt
    // must then reach the stake.
    const after = await controls(page)
    if (JSON.stringify(after) === JSON.stringify(before)) {
      const staked = page.waitForRequest((request) => request.url().includes('/api/fourthought/stake'))
      await byTest(page, 'stake').click()
      expect((await staked).postDataJSON().iris_assessment_receipt).toBeTruthy()
    }
  })

  test('distill splits text into rows', async ({ page }) => {
    await login(page, 'admin')
    await page.goto(`${node().appUrl}/compose`)
    await pick(page, 'mode', 'Multi')
    await byTest(page, 'distill-input').fill(
      'Regular walking improves long-term health. Markets reward patience over time.'
    )
    await byTest(page, 'distill').click()
    await expect(byTest(page, 'row').first()).toBeVisible({ timeout: 60_000 })
    await expect(byTest(page, 'form-error')).toHaveCount(0)
  })
})

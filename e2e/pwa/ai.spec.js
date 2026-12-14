import { expect, test } from '@playwright/test'
import { byTest, login, openCompose, pick, unique } from '../helpers.js'

const hasModelKey = Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY)

/** The composer's pressed type and its verity and valence slider values. */
async function controls (dialog) {
  return {
    type: await byTest(dialog, 'type').locator('[aria-pressed="true"]').innerText(),
    verity: await byTest(dialog, 'verity').getAttribute('aria-valuenow'),
    valence: await byTest(dialog, 'valence').getAttribute('aria-valuenow')
  }
}

test.describe('Iris', () => {
  test.skip(!hasModelKey, 'needs OPENAI_API_KEY or ANTHROPIC_API_KEY')

  test('suggest fills the draft without an error', async ({ page }) => {
    await login(page, 'admin')
    const dialog = await openCompose(page)
    await byTest(dialog, 'thought').fill(unique('Regular walking improves long-term health'))
    const before = await controls(dialog)
    const answer = page.waitForResponse((response) => response.url().includes('/api/fourthought/suggest'))
    await byTest(dialog, 'suggest').click()
    const response = await answer
    expect(response.status(), await response.text()).toBeLessThan(400)
    const suggestion = await response.json()
    // The draft is patched once the request settles, which also ends the button's loading spinner.
    await expect(byTest(dialog, 'suggest').locator('.q-spinner')).toHaveCount(0)
    await expect(byTest(dialog, 'form-error')).toHaveCount(0)

    const typeLabel = suggestion.type[0].toUpperCase() + suggestion.type.slice(1)
    await expect(byTest(dialog, 'type').getByRole('button', { name: typeLabel })).toHaveAttribute('aria-pressed', 'true')
    if (suggestion.type !== 'question' && Number.isFinite(suggestion.verity)) {
      await expect(byTest(dialog, 'verity')).toHaveAttribute('aria-valuenow', String(suggestion.verity))
    }
    if (Number.isFinite(suggestion.valence)) {
      await expect(byTest(dialog, 'valence')).toHaveAttribute('aria-valuenow', String(suggestion.valence))
    }

    // A suggestion that matches the defaults changes no control; its receipt
    // must then reach the stake.
    const after = await controls(dialog)
    if (JSON.stringify(after) === JSON.stringify(before)) {
      const staked = page.waitForRequest((request) => request.url().includes('/api/fourthought/stake'))
      await byTest(dialog, 'stake').click()
      expect((await staked).postDataJSON().iris_assessment_receipt).toBeTruthy()
    }
  })

  test('distill splits text into rows', async ({ page }) => {
    await login(page, 'admin')
    const dialog = await openCompose(page)
    await pick(dialog, 'mode', 'Multi')
    await byTest(dialog, 'distill-input').fill(
      'Regular walking improves long-term health. Markets reward patience over time.'
    )
    await byTest(dialog, 'distill').click()
    await expect(byTest(dialog, 'row').first()).toBeVisible({ timeout: 60_000 })
    await expect(byTest(dialog, 'form-error')).toHaveCount(0)
  })

  test('Review asks Iris, then Commit stake posts the labels shown', async ({ page }) => {
    await login(page, 'admin', { irisReview: true })
    const dialog = await openCompose(page)
    const text = unique('Regular walking improves long-term health')
    await byTest(dialog, 'thought').fill(text)
    await expect(byTest(dialog, 'stake')).toHaveText('Review')
    await byTest(dialog, 'stake').click()
    const review = byTest(page, 'review')
    await expect(review).toBeVisible({ timeout: 60_000 })
    await expect(review).toContainText(text)
    await expect(page).toHaveURL(/#review$/)
    const staked = page.waitForResponse((r) => r.url().includes('/api/fourthought/stake') && r.request().method() === 'POST')
    await byTest(review, 'review-commit').click()
    const response = await staked
    expect(response.status(), await response.text()).toBeLessThan(400)
    expect(response.request().postDataJSON().iris_assessment_receipt).toBeTruthy()
  })
})


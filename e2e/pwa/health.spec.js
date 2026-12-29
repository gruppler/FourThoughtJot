import { expect, test } from '@playwright/test'
import { byTest, login, stakeViaApi, node } from '../helpers.js'

/** Health with a real Self-Health beside the node (`e2e/fixtures/self-health.py`). Agents' work is seeded; none runs. */
test.skip(() => !node().healthUrl, 'needs a Self-Health checkout (SELF_HEALTH_DIR)')

const PREFIX = '/apps/self-health'
const tab = (page) => page.locator('a[href="/health"]')

test('without Self-Health at the address there is no Health', async ({ page }) => {
  // As a server without the rule for it answers: with the app's own page.
  await page.route(`**${PREFIX}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><title>Jot</title>' }))
  await login(page)
  await expect(byTest(page, 'compose').or(page.locator('a[href="/chat"]')).first()).toBeVisible()
  await expect(tab(page)).toHaveCount(0)
  await page.goto(`${node().appUrl}/health`)
  await expect(page).toHaveURL(`${node().appUrl}/`)
})

test('the page shows the member’s own health, and asks before private content goes out', async ({ page }) => {
  const runs = []
  page.on('request', (request) => { if (/\/run$/.test(request.url())) runs.push(request.url()) })
  await login(page)
  await page.goto(node().appUrl)
  await tab(page).first().click()
  // Outside models may not read private content until the person allows it.
  await expect(byTest(page, 'allow-external')).toHaveAttribute('aria-checked', 'false')
  await expect(byTest(page, 'tell-input')).toHaveCount(0)
  await byTest(page, 'allow-external').click()
  await expect(byTest(page, 'tell-input')).toBeVisible()

  await expect(byTest(page, 'check-predicted')).toHaveText('Fiber at 30 g → weight down about 2 lbs')
  await expect(byTest(page, 'check-result')).toContainText('You logged fiber on 6 days, 24 g on average.')
  await expect(byTest(page, 'question')).toHaveCount(2)
  await expect(byTest(page, 'next-text')).toContainText('Your story has an update')
  await expect(page.locator('[data-test="trend"][data-tag="weight"] svg')).toBeVisible()
  await expect(byTest(page, 'lately')).toContainText('Slept seven hours')

  // Nothing of the administrator's, and nothing ran.
  await expect(page.locator('[data-test="trend"][data-tag="peakFlow"]')).toHaveCount(0)
  await expect(page.locator('main, .q-page')).not.toContainText('Administrator\'s own headache')
  expect(runs).toEqual([])
})

for (const width of [390, 1280]) {
  test(`the field for the Nurse has its microphone inside, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.addInitScript(() => {
      for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, name, { value: undefined })
    })
    await login(page)
    for (const [path, button] of [['/health', 'tell-nurse'], ['/health/chat', 'composer']]) {
      await page.goto(`${node().appUrl}${path}`)
      const field = byTest(page, button).locator('.q-field__control').first()
      const mic = field.locator('[data-test="chat-record"]')
      await expect(mic).toBeVisible()
      const [box, at] = [await field.boundingBox(), await mic.boundingBox()]
      expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width)
      expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height)
      if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/mic-${button}-${width}.png` })
      await mic.click()
      await expect(byTest(page, 'recorder-words')).toBeFocused()
      await page.waitForTimeout(400)
      if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/mic-${button}-open-${width}.png` })
      await byTest(page, 'recorder-discard').click()
      await expect(byTest(page, 'chat-recorder')).toHaveCount(0)
    }
  })
}

test('a waiting reading is recorded when approved, and a story update when approved', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/health`)
  const waiting = byTest(page, 'reading-proposal').filter({ hasText: '97' })
  await expect(waiting).toContainText('97')
  await expect(byTest(waiting, 'reading-proposal-late')).toHaveText('Will be recorded as today')
  await byTest(waiting, 'proposal-stake').click()
  await expect(waiting).toHaveCount(0)
  await expect(page.locator('[data-test="trend"][data-tag="bloodOxygen"]')).toContainText('97')

  await page.goto(`${node().appUrl}/health/story`)
  await expect(byTest(page, 'draft-changes')).toContainText('four weeks of weight and mood')
  await byTest(page, 'approve').click()
  await expect(byTest(page, 'draft')).toHaveCount(0)
  await expect(byTest(page, 'story-text')).toContainText('mood grew steadier')
})

test('a reading put away on one device is gone from another once the offer to undo ends', async ({ page, browser }) => {
  await login(page)
  const { dismissals } = await (await page.request.get(`${node().appUrl}${PREFIX}/api/nurse/stakes?conversation_id=jot-health-conversation`)).json()
  test.skip(!dismissals, 'needs a Self-Health that dismisses a proposal')
  const context = await browser.newContext()
  const phone = await context.newPage()
  await login(phone)
  const pulse = (device) => byTest(device, 'reading-proposal').filter({ hasText: '61' })
  for (const device of [page, phone]) {
    await device.goto(`${node().appUrl}/health`)
    await expect(pulse(device)).toHaveCount(1)
  }
  await byTest(pulse(page), 'proposal-discard').click()
  await expect(byTest(page, 'set-aside')).toContainText('Put away')
  await expect(byTest(page, 'set-aside')).not.toContainText('on this device')
  await byTest(page, 'toast-undo').click()
  await expect(pulse(page)).toHaveCount(1)
  await byTest(pulse(page), 'proposal-discard').click()
  await expect(byTest(page, 'set-aside')).toHaveCount(0, { timeout: 20_000 })
  await expect(async () => {
    await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(pulse(phone)).toHaveCount(0, { timeout: 1000 })
  }).toPass()
  await context.close()
})

test('something new the Doctor asks about can be tracked', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/health`)
  const question = page.locator('[data-test="question"][data-tag="sleepHours"]')
  await byTest(question, 'start-tracking').click()
  await byTest(question, 'tracking-create').click()
  await expect(byTest(question, 'reading')).toBeVisible()
})

test('something of one\'s own can be tracked from the trends page', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/health/trends`)
  await byTest(page, 'track-new').click()
  await expect(byTest(page, 'track-choice').first()).toBeVisible()
  await byTest(page, 'start-tracking').click()
  if (process.env.JOT_E2E_SHOTS) {
    for (const width of [390, 1200]) {
      await page.setViewportSize({ width, height: 1000 })
      await byTest(page, 'track-choices').scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/track-new-${width}.png`, fullPage: true })
    }
  }
  await page.getByLabel('Name', { exact: true }).fill('Cold showers')
  await byTest(page, 'tracking-create').click()
  await expect(page).toHaveURL(/\/health\/trends\/coldShowers$/)
  await expect(byTest(page, 'reading')).toBeVisible()
})

test('the trend, reports, and conversation pages open on their own', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/health/trends/weight`)
  await expect(byTest(page, 'trend-chart').locator('path')).toBeVisible()
  await expect(byTest(page, 'trend-reading').first()).toContainText('lbs')
  await page.goto(`${node().appUrl}/health/reports`)
  await expect(byTest(page, 'report-summary')).toContainText('eased down over four weeks')
  await expect(byTest(page, 'report-links')).toContainText('Caffeine and stress rise together, strongly')
  await page.goto(`${node().appUrl}/health/chat`)
  await expect(byTest(page, 'empty')).toContainText('Tell the Nurse in your own words')
})

test('everything to tap is large enough on a phone, and nothing runs off the side', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 })
  await login(page)
  for (const [path, ready] of [['/health', '[data-test="trend"]'], ['/health/reports', '[data-test="report-summary"]'], ['/health/story', '[data-test="draft"], [data-test="story-text"]'], ['/health/trends/weight', '[data-test="trend-chart"]'], ['/health/trends', '[data-test="track-new"]'], ['/health/thoughts', '[data-test="thoughts"]']]) {
    await page.goto(node().appUrl + path)
    await expect(page.locator(ready).first()).toBeVisible()
    const small = await page.locator('.q-page').evaluate((el) => [...el.querySelectorAll('button, a.q-btn, [role="button"]')]
      // Jot's own thought cards have sizes of their own.
      .filter((b) => !b.closest('[data-test="lately"], [data-test="thoughts"]') && b.checkVisibility())
      // A segmented control's border is part of its height.
      .map((b) => b.closest('.jot-segmented') ?? b)
      .filter((b) => b.getBoundingClientRect().height < 43.5)
      .map((b) => `${b.dataset.test ?? b.className}: ${b.getBoundingClientRect().height}`))
    expect(small, path).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0)
  }
})

test('Lately has only the member’s own thoughts, and a thread from it stays Health’s in the navigation', async ({ page, browser }) => {
  const admin = await (await browser.newContext()).newPage()
  await login(admin, 'admin')
  await stakeViaApi(admin, { thought: 'The clinic has moved.', type: 'statement', domain: 'health', tier: 'local' })
  await login(page)
  await page.goto(`${node().appUrl}/health`)
  const lately = byTest(page, 'lately')
  await expect(lately).toContainText('Slept seven hours')
  await expect(lately).not.toContainText('The clinic has moved')
  await lately.getByText('Slept seven hours').click()
  await expect(page).toHaveURL(/\/t\//)
  const lit = page.locator('[data-test="rail-item"].q-item--active')
  await expect(lit).toHaveText('Health')
  await expect(byTest(page, 'rail-page').last()).toHaveText('Thread')
  await page.reload()
  await expect(lit).toHaveText('Health')
  await byTest(page, 'rail-page').first().click()
  await expect(page).toHaveURL(/\/health\/chat$/)
  await expect(lit).toHaveText('Health')
})

test('See all lists the member’s own thoughts, their Nurse’s included', async ({ page }) => {
  await login(page)
  await page.goto(`${node().appUrl}/health`)
  await byTest(page, 'lately-all').click()
  await expect(page).toHaveURL(/\/health\/thoughts$/)
  await expect(page.locator('[data-test="rail-page"][aria-current="page"]')).toHaveText('Thoughts')
  const thoughts = byTest(page, 'thoughts')
  await expect(thoughts).toContainText('Slept seven hours')
  await expect(thoughts).toContainText('Walked to work and felt better for it.')
  await expect(thoughts).not.toContainText('Administrator\'s own headache')
  await expect(thoughts).not.toContainText('The clinic has moved')
  await thoughts.getByText('Slept seven hours').click()
  await expect(page).toHaveURL(/\/t\//)
  await page.goBack()
  await expect(thoughts).toContainText('Slept seven hours')
})

// Last: it changes the models for the tests after it.
test('an administrator chooses Health’s models on Admin’s Models page, beside Iris’s', async ({ page }) => {
  await login(page, 'admin')
  await page.goto(`${node().appUrl}/admin/models`)
  await byTest(page, 'admin-models-for').getByRole('button', { name: 'Health' }).click()
  await expect(byTest(page, 'admin-models-mode')).toContainText('How Health\'s agents run')
  await byTest(page, 'admin-models-mode-api').click()
  await byTest(page, 'admin-models-chat').click()
  await page.getByRole('option', { name: 'Opus 5.5' }).click()
  await byTest(page, 'admin-models-save').click()
  await expect(byTest(page, 'admin-status')).toHaveText('Saved')
  await page.reload()
  await expect(page.getByText('Opus 5.5')).toBeVisible()
  await expect(byTest(page, 'admin-models-save')).toBeDisabled()
  // Iris's own are as they were.
  const modes = await page.evaluate(async () => Promise.all(['', '/apps/self-health'].map(async (at) => (await (await fetch(`${at}/api/inference/settings`)).json()).mode)))
  expect(modes).toEqual([expect.not.stringMatching(/^api$/), 'api'])
})

import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

const PANELS = [
  ['chat-reference-open', 'chat-reference-picker'],
  ['chat-commands-open', 'chat-commands-panel'],
  ['chat-documents-open', 'chat-documents'],
  ['chat-record', 'chat-recorder']
]

for (const width of [390, 1280]) {
  test(`the panels above the message box look alike, one at a time, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    // Speech recognition that never says it has ended.
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        static available = async () => 'available'
        get processLocally () { return true }
        set processLocally (_) {}
        start () { setTimeout(() => this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'The river rose.' }], { isFinal: false })] }), 100) }
        stop () {}
        abort () {}
      }
    })
    await login(page, 'admin')
    test.skip((await page.request.get(`${node().appUrl}/api/chat/documents`)).status() === 404, 'needs Rhizome 0.1.8')
    await page.goto(`${node().appUrl}/chat`)
    const composer = await byTest(page, 'composer').boundingBox()
    // The commands' button is the last of the tools: beside the message on a wide screen.
    await expect(byTest(page, 'chat-tools').getByRole('button').last()).toHaveAttribute('data-test', 'chat-commands-open')
    // The microphone is inside the message box, by its last line as it grows.
    const field = byTest(page, 'composer').locator('.q-field__control')
    await byTest(page, 'input').fill('One\nTwo\nThree')
    const [box, mic] = [await field.boundingBox(), await field.locator('[data-test="chat-record"]').boundingBox()]
    expect(mic.x + mic.width).toBeLessThanOrEqual(box.x + box.width)
    expect(box.y + box.height - (mic.y + mic.height)).toBeLessThanOrEqual(4)
    expect(mic.y).toBeGreaterThan(box.y)
    if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/mic-chat-${width}.png` })
    await byTest(page, 'input').fill('')
    const looks = []
    for (const [button, panel] of PANELS) {
      await byTest(page, button).click()
      await expect(byTest(page, panel)).toBeVisible()
      for (const [, other] of PANELS) if (other !== panel) await expect(byTest(page, other)).toHaveCount(0)
      // Its opening has settled.
      await page.waitForTimeout(400)
      if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/panel-${panel}-${width}.png` })
      looks.push(await byTest(page, panel).evaluate((el) => {
        const { left, right, bottom } = el.getBoundingClientRect()
        const { borderRadius, backgroundColor } = getComputedStyle(el)
        const header = el.firstElementChild.getBoundingClientRect().height
        return { left, right, bottom, borderRadius, backgroundColor, header }
      }))
    }
    for (const look of looks) expect(look).toEqual(looks[0])
    expect([looks[0].left, looks[0].right]).toEqual([composer.x, composer.x + composer.width])

    // Stop answers though the browser does not.
    await byTest(page, 'chat-record').click()
    await expect(byTest(page, 'chat-record')).toHaveAttribute('aria-label', 'Record what you say')
    await expect(byTest(page, 'chat-recorder')).toHaveCount(0)
    const { documents } = await (await page.request.get(`${node().appUrl}/api/chat/documents`)).json()
    expect(documents.some((d) => d.name.startsWith('Transcript-'))).toBe(true)

    // Nothing is left for the specs after it.
    await byTest(page, 'clear').click()
    await byTest(page, 'clear-confirm').click()
    await expect(byTest(page, 'empty')).toBeVisible()
    await expect(byTest(page, 'chat-documents-count')).toHaveCount(0)
  })
}

test('where the browser cannot turn speech into text, the keyboard can', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, name, { value: undefined })
  })
  await login(page, 'admin')
  test.skip((await page.request.get(`${node().appUrl}/api/chat/documents`)).status() === 404, 'needs Rhizome 0.1.8')
  await page.goto(`${node().appUrl}/chat`)
  await byTest(page, 'chat-record').click()
  await expect(byTest(page, 'recorder-words')).toBeFocused()
  await page.keyboard.type('The river rose.')
  await page.waitForTimeout(400)
  if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/dictation-390.png` })
  await byTest(page, 'recorder-save').click()
  await expect(byTest(page, 'chat-recorder')).toHaveCount(0)
  const { documents } = await (await page.request.get(`${node().appUrl}/api/chat/documents`)).json()
  expect(documents.some((d) => d.name.startsWith('Transcript-'))).toBe(true)
  await byTest(page, 'clear').click()
  await byTest(page, 'clear-confirm').click()
  await expect(byTest(page, 'empty')).toBeVisible()
})

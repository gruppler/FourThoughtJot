import { expect, test } from '@playwright/test'
import { byTest, login, node } from '../helpers.js'

const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })

for (const width of [360, 1280]) {
  test(`documents are given to Iris, and taken back, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await login(page)
    test.skip((await page.request.get(`${node().appUrl}/api/chat/documents`)).status() === 404, 'needs Rhizome 0.1.8')
    await page.goto(`${node().appUrl}/chat`)
    await byTest(page, 'chat-documents-open').click()
    await byTest(page, 'chat-document-picker').setInputFiles([
      file(`A rather long name for the notes of the river meeting ${width}.txt`, `The river rose at ${width}.`),
      file('Transcript-2026-12-22T12-00-00-000Z.txt', `I said it would rise at ${width}.`),
      { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) }
    ])
    await expect(byTest(page, 'chat-document')).toHaveCount(2)
    await expect(byTest(page, 'chat-document-problem')).toContainText('photo.png: Supported documents')
    await expect(byTest(page, 'chat-document-review')).toHaveCount(1)
    // The panel's opening has settled.
    await page.waitForTimeout(400)
    if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/documents-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await page.reload()
    await expect(byTest(page, 'chat-documents-count')).toHaveText('2')
    await byTest(page, 'chat-documents-open').click()
    await byTest(page, 'chat-document-remove').first().click()
    await expect(byTest(page, 'chat-document')).toHaveCount(1)
    await byTest(page, 'chat-document-remove').click()
    await expect(byTest(page, 'chat-documents-count')).toHaveCount(0)
  })
}

import { expect, test } from '@playwright/test'
import { login, node, stakeViaApi } from '../helpers.js'

async function seed (page, messages) {
  await page.evaluate(async (messages) => {
    const account = await (await fetch('/api/account')).json()
    const current = await (await fetch('/api/chat/history')).json()
    await fetch('/api/chat/history', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Rhizome-CSRF': account.csrf_token }, body: JSON.stringify({ speaker_id: current.speaker_id, revision: current.revision, messages }) })
  }, messages)
}

test.describe('editing a question on a phone', () => {
  test.use({ viewport: { width: 390, height: 640 }, hasTouch: true, isMobile: true })

  test('scrolls the form into view between the chat bars, and above the keyboard', async ({ page }) => {
    await login(page, 'admin')
    const entries = [await stakeViaApi(page, { thought: 'The river is rising faster each spring.' }),
      await stakeViaApi(page, { thought: 'Will it flood the town this year?', type: 'question' })]
    const refer = entries.map((e) => `- [#${e.id}](/fourthought?thought=${e.id}) (${e.type}): "${e.thought}"`).join('\n')
    await page.goto(`${node().appUrl}/chat`)
    const long = 'A long answer. '.repeat(40)
    await seed(page, [{ role: 'user', content: `First question\n\nThoughts I'm referring to:\n${refer}` }, { role: 'assistant', content: long },
      { role: 'user', content: 'Second question' }, { role: 'assistant', content: long }])
    await page.reload()
    await expect(page.locator('[data-message-index="3"]')).toBeVisible()
    // The first question's edit button sits just above the message box.
    const edit = page.locator('[data-message-index="0"] [data-test="message-edit-start"]')
    await edit.scrollIntoViewIfNeeded()
    const bottomBar = await page.locator('.chat-page__bottom').boundingBox()
    const at = await edit.boundingBox()
    await page.evaluate((by) => window.scrollBy(0, by), at.y + at.height - bottomBar.y + 4)
    await edit.tap()
    const form = page.locator('[data-test="message-edit"]')
    await expect(form).toBeVisible()
    // A phone's keyboard coming up shrinks what shows.
    await page.setViewportSize({ width: 390, height: 420 })
    await expect.poll(async () => {
      const box = await form.boundingBox()
      const bar = await page.locator('.chat-page__bottom').boundingBox()
      const header = await page.locator('.chat-page__header').boundingBox()
      return box.y >= header.y + header.height && box.y + box.height <= bar.y
    }).toBe(true)
    await seed(page, [])
  })
})

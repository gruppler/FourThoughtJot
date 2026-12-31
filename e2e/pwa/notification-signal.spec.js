import { expect, test } from '@playwright/test'
import { byTest, login, node, stakeViaApi, unique } from '../helpers.js'

test('a notification arrives by the one open connection, without being asked for', async ({ page, browser }) => {
  test.setTimeout(120000)
  // Every feed connection this document opens, counted in the page itself.
  await page.addInitScript(() => {
    window.feedSockets = []
    window.WebSocket = class extends window.WebSocket {
      constructor (url, ...rest) {
        super(url, ...rest)
        if (String(url).endsWith('/ws/fourthought/feed')) window.feedSockets.push(this)
      }
    }
  })
  const sockets = () => page.evaluate(() => window.feedSockets.map((ws) => ws.readyState))
  await login(page)
  const capabilities = await (await page.request.get(`${node().appUrl}/api/fourthought/capabilities`)).json()
  test.skip(!capabilities.features?.includes('activity_events'), 'this node does not announce notifications')
  const mine = await stakeViaApi(page, { thought: unique('E2E thought awaiting an answer') })
  const other = await browser.newPage()
  await login(other, 'admin')

  await page.goto(`${node().appUrl}/`)
  await expect(byTest(page, 'feed-item').first()).toBeVisible()
  await expect.poll(sockets).toEqual([1])
  await page.waitForTimeout(3000)
  const asked = []
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/feedback') asked.push(Date.now()) })
  await page.waitForTimeout(22000)
  expect(asked).toHaveLength(0)

  const answer = page.waitForResponse(async (response) =>
    new URL(response.url()).pathname === '/api/feedback' &&
    (await response.json()).incoming.some((item) => item.event === 'reply' && item.target.thought.endsWith(`:${mine.id}`)), { timeout: 20000 })
  await stakeViaApi(other, { thought: unique('E2E the answer'), reply_to: mine.id })
  await answer
  expect(await sockets()).toEqual([1])
  await other.close()
})

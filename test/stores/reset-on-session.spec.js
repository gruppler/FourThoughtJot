import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import { resetOnSessionChange } from 'src/stores/reset-on-session.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

let stop
afterEach(() => stop?.())

async function loadedFeed () {
  const session = useSessionStore()
  await session.login('alice', 'correct horse battery')
  stop = resetOnSessionChange()
  const feed = useFeedStore()
  await feed.setFilters({ type: 'question' })
  expect(feed.ids).toEqual([3])
  return { session, feed, reset: vi.spyOn(feed, 'reset') }
}

describe('resetOnSessionChange', () => {
  it('empties the feed on logout', async () => {
    const { session, feed } = await loadedFeed()
    await session.logout()
    expect(feed.ids).toEqual([])
    expect(feed.filters.type).toBe('')
  })

  it('empties the feed on expire', async () => {
    const { session, feed } = await loadedFeed()
    session.expire()
    expect(feed.ids).toEqual([])
  })

  it('resets when another account signs in without a logout', async () => {
    const { session, reset } = await loadedFeed()
    await session.login('reader', 'fictional reader password')
    expect(reset).toHaveBeenCalled()
  })

  it('resets when the home node changes', async () => {
    const { session, reset } = await loadedFeed()
    session.nodeUrl = 'https://other.test'
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('resets when the account loses its speaker', async () => {
    const { session, reset } = await loadedFeed()
    session.account = {}
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('empties the thread on logout, account change and node change', async () => {
    const { session } = await loadedFeed()
    const thread = useThreadStore()
    await thread.open('2')
    const reset = vi.spyOn(thread, 'reset')
    const feedReset = vi.spyOn(useFeedStore(), 'reset')
    await session.logout()
    expect(thread.nodes).toEqual({})
    expect(thread.votes).toEqual({})
    const afterLogout = reset.mock.calls.length
    expect(afterLogout).toBeGreaterThan(0)
    await session.login('reader', 'fictional reader password')
    const afterLogin = reset.mock.calls.length
    expect(afterLogin).toBeGreaterThan(afterLogout)
    session.nodeUrl = 'https://other.test'
    expect(reset.mock.calls.length).toBe(afterLogin + 1)
    expect(reset.mock.calls.length).toBe(feedReset.mock.calls.length)
  })

  it('leaves the feed alone when the same session is refreshed', async () => {
    const { session, reset } = await loadedFeed()
    await session.refreshCsrf()
    expect(reset).not.toHaveBeenCalled()
  })

  it('stops watching', async () => {
    const { session, reset } = await loadedFeed()
    stop()
    session.expire()
    expect(reset).not.toHaveBeenCalled()
    stop = null
  })
})

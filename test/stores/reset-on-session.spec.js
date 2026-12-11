import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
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

  describe('composer', () => {
    const ALICE = ['alice', 'correct horse battery']
    const READER = ['reader', 'fictional reader password']

    /** Alice signed in, with a saved reply draft quoting her private parent thought. */
    async function aliceDrafting () {
      const session = useSessionStore()
      await session.login(...ALICE)
      stop = resetOnSessionChange()
      const composer = useComposerStore()
      await composer.load()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      composer.setReplyTarget({ id: 1, thought: 'Private parent.', username: 'Alice' })
      composer.update({ thought: 'Half-written reply.', references: [{ id: 2, preview: 'Quoted.' }] })
      await vi.advanceTimersByTimeAsync(500)
      vi.useRealTimers()
      await vi.waitFor(async () => expect((await getKV().get(KEYS.draft))?.thought).toBe('Half-written reply.'))
      return { session, composer }
    }

    async function reloaded () {
      setActivePinia(createPinia())
      await useSessionStore().init()
      const composer = useComposerStore()
      await composer.load()
      return composer
    }

    it('is emptied when another account signs in after a logout, also after a reload', async () => {
      const { session, composer } = await aliceDrafting()
      await composer.distill('One. Two.')
      await session.logout()
      await session.login(...READER)
      expect(composer.draft.thought).toBe('')
      expect(composer.draft.reply_to).toBeNull()
      expect(composer.draft.references).toEqual([])
      expect(composer.replyTarget).toBeNull()
      expect(composer.multi).toEqual([])
      expect(composer.mode).toBe('single')
      const fresh = await reloaded()
      expect(fresh.draft.thought).toBe('')
      expect(fresh.replyTarget).toBeNull()
    })

    it('is emptied when another account signs in without a logout', async () => {
      const { session, composer } = await aliceDrafting()
      await session.login(...READER)
      expect(composer.draft.thought).toBe('')
      expect(composer.replyTarget).toBeNull()
      expect((await reloaded()).draft.thought).toBe('')
    })

    it('Review Focus 1: is kept through an expiry and a re-login by the same user', async () => {
      const { session, composer } = await aliceDrafting()
      session.expire()
      rhizome.state.session = null
      await session.login(...ALICE)
      expect(composer.draft.thought).toBe('Half-written reply.')
      expect(composer.replyTarget).toMatchObject({ id: 1, thought: 'Private parent.' })
      const fresh = await reloaded()
      expect(fresh.draft).toMatchObject({ thought: 'Half-written reply.', reply_to: 1 })
    })

    it('is kept when the session is learned at start', async () => {
      await getKV().set(KEYS.draft, { speakerId: 'spk-alice', nodeUrl: useSessionStore().nodeUrl, thought: 'Kept.' })
      rhizome.signIn('alice')
      stop = resetOnSessionChange()
      const composer = useComposerStore()
      const forget = vi.spyOn(composer, 'forgetAccount')
      await useSessionStore().init()
      await composer.load()
      expect(forget).not.toHaveBeenCalled()
      expect(composer.draft.thought).toBe('Kept.')
    })

    it('is emptied when the home node changes, but not when it is first learned', async () => {
      const session = useSessionStore()
      session.nodeUrl = null
      stop = resetOnSessionChange()
      const forget = vi.spyOn(useComposerStore(), 'forgetAccount')
      session.nodeUrl = 'https://one.test'
      session.nodeUrl = null
      session.nodeUrl = 'https://one.test'
      expect(forget).not.toHaveBeenCalled()
      session.nodeUrl = 'https://two.test'
      expect(forget).toHaveBeenCalledTimes(1)
    })
  })

  it('stops watching', async () => {
    const { session, reset } = await loadedFeed()
    stop()
    session.expire()
    expect(reset).not.toHaveBeenCalled()
    stop = null
  })
})

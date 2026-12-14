import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { createPinia, setActivePinia } from 'pinia'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { FakeBroadcastChannel, postFromAnotherTab } from '../fakes/broadcast-channel.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { revalidateOnSessionChange } from 'src/services/session-sync.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import { resetOnSessionChange } from 'src/stores/reset-on-session.js'

beforeEach(() => atNodeOrigin())

const stops = []
afterEach(async () => {
  stops.splice(0).forEach((stop) => stop())
  await resetApp()
})

const ALICE = ['alice', 'correct horse battery']

/**
 * Tab 1 is wired like the app (resets and session sync) and signed in as
 * alice with a feed, a thread and a draft. Tab 2 shares the cookie and
 * learned the same session. Both tabs share this module's channel, so a
 * post from tab 2 is handed to tab 1 with `deliver()`.
 */
async function twoTabs () {
  const one = createPinia()
  const two = createPinia()
  setActivePinia(one)
  const session = useSessionStore(one)
  await session.login(...ALICE)
  stops.push(resetOnSessionChange(), revalidateOnSessionChange(session))
  const feed = useFeedStore(one)
  await feed.setFilters({ type: 'question' })
  const thread = useThreadStore(one)
  await thread.open('2')
  const composer = useComposerStore(one)
  await composer.load()
  setActivePinia(two)
  await useSessionStore(two).init()
  expect(useSessionStore(two).status).toBe('authenticated')
  FakeBroadcastChannel.posted = []
  return { one, two, session, feed, thread, composer }
}

// The session's posts only: the stores also post storage changes on their own channel.
const sessionPosts = () => FakeBroadcastChannel.posted.splice(0).filter((post) => post.name === 'jot-session')

function deliver () {
  for (const { name, data } of sessionPosts()) postFromAnotherTab(name, data)
}

function offline () {
  const accountCalls = []
  server.events.on('request:start', ({ request }) => {
    if (new URL(request.url).pathname === '/api/account') accountCalls.push(request)
  })
  server.use(...rhizome({
    'GET /api/account': () => HttpResponse.error(),
    'POST /api/account/logout': () => HttpResponse.error()
  }))
  return accountCalls
}

describe('a logout in another tab', () => {
  it('ends the session here without asking the node, and resets what it showed', async () => {
    const { two, session, feed, thread, composer } = await twoTabs()
    composer.update({ thought: 'Alice only.' })
    composer.cancelPersist()
    expect(feed.ids).not.toEqual([])
    expect(Object.keys(thread.nodes)).not.toEqual([])
    const accountCalls = offline()
    await useSessionStore(two).logout()
    const posts = sessionPosts()
    expect(posts).toEqual([
      { name: 'jot-session', data: { type: 'session.changed', reason: 'logout', speakerId: 'spk-alice' } }
    ])
    for (const { name, data } of posts) postFromAnotherTab(name, data)
    await vi.waitFor(() => expect(session.status).toBe('anonymous'))
    expect(session.account).toBeNull()
    expect(session.csrfToken).toBeNull()
    expect(feed.ids).toEqual([])
    expect(thread.nodes).toEqual({})
    expect(composer.draft.thought).toBe('')
    expect(accountCalls).toHaveLength(0)
  })

  it('N4: drops a draft save still pending here', async () => {
    const { two, composer } = await twoTabs()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    composer.update({ thought: 'Alice only.' })
    offline()
    await useSessionStore(two).logout()
    expect(await getKV().get(KEYS.draft)).toBeUndefined()
    deliver()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await getKV().get(KEYS.draft)).toBeUndefined()
  })

  it('keeps a newer login applied here when the logout arrives after it', async () => {
    const { two, session } = await twoTabs()
    const accountCalls = []
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/api/account') accountCalls.push(request)
    })
    await useSessionStore(two).logout()
    const three = createPinia()
    setActivePinia(three)
    const reader = await useSessionStore(three).login('reader', 'fictional reader password')
    const [logout, login] = sessionPosts()
    expect(logout.data).toMatchObject({ reason: 'logout', speakerId: 'spk-alice' })
    postFromAnotherTab(login.name, login.data)
    await vi.waitFor(() => expect(session.displayName).toBe('Reader'))
    expect(accountCalls).toHaveLength(1)
    postFromAnotherTab(logout.name, logout.data)
    await vi.waitFor(() => expect(accountCalls).toHaveLength(2))
    await session.revalidate()
    expect(session.status).toBe('authenticated')
    expect(session.displayName).toBe('Reader')
    expect(session.csrfToken).toBe(reader.csrf_token)
  })
})

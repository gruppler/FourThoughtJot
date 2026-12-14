import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useThreadStore } from 'src/stores/thread.js'
import { summaryKey, useVoteSummariesStore } from 'src/stores/vote-summaries.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function signedIn () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  return useVoteSummariesStore()
}

const requestsTo = (path) => {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === path) seen.push(Object.fromEntries(url.searchParams))
  })
  return seen
}

describe('useVoteSummariesStore', () => {
  it('loads a summary once, with the peer of a remote entry', async () => {
    rhizome.state.votes.push({ id: 1, verity: 0.9, valence: 0.4, speaker_id: 'spk-reader' })
    const store = await signedIn()
    const seen = requestsTo('/api/fourthought/votes')
    store.request({ id: 1 })
    store.request({ id: 1 })
    store.request({ id: 101, remote: true, peer_id: 'peer-1' })
    await vi.waitFor(() => expect(store.get({ id: 1 })?.aggregate?.count).toBe(1))
    expect(seen).toEqual([{ id: '1' }, { id: '101', peer_id: 'peer-1' }])
    expect(summaryKey({ id: 101, remote: true, peer_id: 'peer-1' })).toBe('peer-1:101')
  })

  it('runs at most four requests at a time', async () => {
    const releases = []
    server.use(...rhizome({
      'GET /api/fourthought/votes': () => new Promise((resolve) => releases.push(() => resolve(HttpResponse.json({ original: {}, aggregate: null, iris: null }))))
    }))
    const store = await signedIn()
    for (let id = 1; id <= 6; id++) store.request({ id })
    await vi.waitFor(() => expect(releases).toHaveLength(4))
    releases[0]()
    await vi.waitFor(() => expect(releases).toHaveLength(5))
  })

  it('asks again after a failure', async () => {
    let fail = true
    server.use(...rhizome({
      'GET /api/fourthought/votes': () => (fail ? HttpResponse.json({ error: 'boom' }, { status: 500 }) : HttpResponse.json({ original: {}, aggregate: { verity: 1, valence: 0, count: 2 }, iris: null }))
    }))
    const store = await signedIn()
    store.request({ id: 1 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store.get({ id: 1 })).toBeNull()
    fail = false
    store.request({ id: 1 })
    await vi.waitFor(() => expect(store.get({ id: 1 })?.aggregate?.count).toBe(2))
  })

  it('takes the summaries the open thread loads, and forgets them on reset', async () => {
    const store = await signedIn()
    await useThreadStore().open('2')
    expect(store.get({ id: 2 })).toMatchObject({ original: { verity: 0.5, valence: 0 }, aggregate: null, iris: null })
    store.reset()
    expect(store.get({ id: 2 })).toBeNull()
  })
})

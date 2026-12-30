import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useFeedReferencesStore } from 'src/stores/feed-references.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function signedIn () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  return useFeedReferencesStore()
}

function asked (path) {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === path) seen.push(url)
  })
  return seen
}

// Holds every answer on `path` until `release()`.
function hold (method, path, answer) {
  const held = []
  server.use(http[method](`${NODE}${path}`, () => new Promise((resolve) => held.push(() => resolve(answer())))))
  return { held, release: () => held.splice(0).forEach((go) => go()) }
}

const thoughtOf = (id) => rhizome.state.entries.find((e) => e.id === id).thought

const failWith = (path, status) => server.use(http.get(`${NODE}${path}`, () => HttpResponse.json({ error: 'boom' }, { status }), { once: true }))

describe('useFeedReferencesStore', () => {
  it('reads what the cards cite in one batch, once, and reports the missing', async () => {
    rhizome.state.features = ['references_batch']
    const refs = await signedIn()
    const cited = rhizome.state.entries[0]
    const batches = asked('/api/fourthought/references')
    const cards = [{ id: 'a', references: [cited.id, 999999] }, { id: 'b', references: [cited.id] }]
    expect(refs.of(cards[0])).toEqual([{ id: cited.id, loading: true }, { id: 999999, loading: true }])
    await refs.read(cards)
    await refs.read(cards)
    expect(batches).toHaveLength(1)
    expect(batches[0].searchParams.get('ids')).toBe(`${cited.id},999999`)
    const [found, missing] = refs.of(cards[0])
    expect(found.entry.thought).toBe(cited.thought)
    expect(missing).toMatchObject({ id: 999999, unavailable: true })
  })

  it('shows a reply\'s parent once, as its parent, not again among what it cites', async () => {
    const refs = await signedIn()
    expect(refs.of({ id: 280, reply_to: 217, references: [217, 3] })).toEqual([{ id: 3, loading: true }])
  })

  it('asks one by one where the node has no batch, and starts over for another source', async () => {
    const refs = await signedIn()
    const cited = rhizome.state.entries[0]
    const single = asked('/api/fourthought/reference')
    await refs.read([{ id: 'a', references: [cited.id] }])
    expect(single).toHaveLength(1)
    expect(refs.of({ references: [cited.id] })[0].entry.thought).toBe(cited.thought)
    refs.read([], 'peer-1')
    expect(refs.of({ references: [cited.id] })[0]).toEqual({ id: cited.id, loading: true })
  })
  it('takes cited thoughts already in the feed from the source they were listed for', async () => {
    const refs = await signedIn()
    const feed = useFeedStore()
    feed.upsert({ id: 1, thought: 'In the feed.' })
    feed.upsert({ id: 'p9', remote: true, peer_id: 'peer-1', thought: 'From the peer.' })
    feed.upsert({ id: 'p8', remote: true, peer_id: 'peer-2', thought: 'From another peer.' })
    const single = asked('/api/fourthought/reference')
    await refs.read([{ id: 'a', references: [1] }])
    expect(single).toHaveLength(0)
    expect(refs.of({ references: [1] })[0].entry.thought).toBe('In the feed.')
    await refs.read([{ id: 'b', references: ['p9', 'p8', 1] }], 'peer-1')
    expect(refs.entryFor('p9', 'peer-1').thought).toBe('From the peer.')
    expect(refs.entryFor('p9')).toBeNull()
    expect(single.map((url) => [url.searchParams.get('id'), url.searchParams.get('peer_id')])).toEqual([['p8', 'peer-1'], ['1', 'peer-1']])
  })

  it("asks each peer for what its own thoughts cite, in a list of everyone's", async () => {
    rhizome.state.features = ['references_batch']
    const refs = await signedIn()
    const batches = asked('/api/fourthought/references')
    await refs.read([{ id: 3, references: [1] }, { id: 's9', remote: true, peer_id: 'peer-1', references: ['s8', 's7'] }])
    expect(batches.map((url) => [url.searchParams.get('ids'), url.searchParams.get('peer_id')])).toEqual([['1', null], ['s8,s7', 'peer-1']])
  })

  it('reads what a reply answers, and shows it as its parent', async () => {
    const refs = await signedIn()
    const reply = { id: 'r', reply_to: 2 }
    expect(refs.parentOf({ id: 'root' })).toBeNull()
    expect(refs.parentOf(reply)).toEqual({ id: 2, loading: true })
    await refs.read([reply])
    expect(refs.parentOf(reply).entry.thought).toBe(thoughtOf(2))
  })

  it('drops what it was reading when another source is shown before the node said what it offers', async () => {
    const refs = await signedIn()
    const single = asked('/api/fourthought/reference')
    const reading = refs.read([{ id: 'a', references: [1] }])
    refs.read([], 'peer-1')
    await reading
    expect(single).toHaveLength(0)
    expect(refs.references).toEqual({})
  })

  it('drops a batch that arrives after another source is shown', async () => {
    rhizome.state.features = ['references_batch']
    const refs = await signedIn()
    await useCapabilitiesStore().load()
    const answer = hold('get', '/api/fourthought/references', () => HttpResponse.json({ entries: { 1: rhizome.state.entries[0] }, unavailable: {} }))
    const reading = refs.read([{ id: 'a', references: [1] }])
    await vi.waitFor(() => expect(answer.held).toHaveLength(1))
    refs.read([], 'peer-1')
    answer.release()
    await reading
    expect(refs.references).toEqual({})
  })

  it('drops a single thought that arrives after another source is shown', async () => {
    const refs = await signedIn()
    await useCapabilitiesStore().load()
    const answer = hold('get', '/api/fourthought/reference', () => HttpResponse.json({ entry: rhizome.state.entries[0] }))
    const reading = refs.read([{ id: 'a', references: [1] }])
    await vi.waitFor(() => expect(answer.held).toHaveLength(1))
    refs.read([], 'peer-1')
    answer.release()
    await reading
    expect(refs.references).toEqual({})
  })

  it('drops a failure that arrives after another source is shown', async () => {
    const refs = await signedIn()
    await useCapabilitiesStore().load()
    const answer = hold('get', '/api/fourthought/reference', () => HttpResponse.json({ error: 'gone' }, { status: 404 }))
    const reading = refs.read([{ id: 'a', references: [1] }])
    await vi.waitFor(() => expect(answer.held).toHaveLength(1))
    refs.read([], 'peer-1')
    answer.release()
    await reading
    expect(refs.references).toEqual({})
  })

  it('reports a thought missing from a batch without a reason', async () => {
    rhizome.state.features = ['references_batch']
    server.use(http.get(`${NODE}/api/fourthought/references`, () => HttpResponse.json({ entries: {} })))
    const refs = await signedIn()
    await refs.read([{ id: 'a', references: [5] }])
    expect(refs.of({ references: [5] })).toEqual([{ id: 5, unavailable: true, reason: '' }])
  })

  it('asks again for the thoughts the node put off, which load meanwhile', async () => {
    rhizome.state.features = ['references_batch']
    const later = 'too many remote references in one request; retry later'
    server.use(http.get(`${NODE}/api/fourthought/references`, () => HttpResponse.json({ entries: { 1: rhizome.state.entries[0] }, unavailable: { 2: later } }), { once: true }))
    const refs = await signedIn()
    const batches = asked('/api/fourthought/references')
    await refs.read([{ id: 'a', references: [1, 2] }])
    expect(batches.map((url) => url.searchParams.get('ids'))).toEqual(['1,2', '2'])
    expect(refs.of({ references: [2] })[0].entry.thought).toBe(thoughtOf(2))
  })

  it('shows what the node keeps putting off as unavailable, and asks again next time', async () => {
    rhizome.state.features = ['references_batch']
    const refs = await signedIn()
    await useCapabilitiesStore().load()
    vi.useFakeTimers()
    try {
      const references = vi.spyOn(useRhizome(), 'references').mockResolvedValue({ entries: {}, unavailable: { 1: 'retry later' } })
      const cards = [{ id: 'a', references: [1] }]
      const reading = refs.read(cards)
      await vi.runAllTimersAsync()
      await reading
      expect(refs.of(cards[0])).toEqual([{ id: 1, unavailable: true, reason: '' }])
      references.mockResolvedValue({ entries: { 1: { id: 1, thought: 'Here now.' } } })
      await refs.read(cards)
      expect(refs.of(cards[0])[0].entry.thought).toBe('Here now.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks for a failed batch again next time', async () => {
    rhizome.state.features = ['references_batch']
    failWith('/api/fourthought/references', 500)
    const refs = await signedIn()
    const batches = asked('/api/fourthought/references')
    const cards = [{ id: 'a', references: [1] }]
    await refs.read(cards)
    expect(refs.of(cards[0])).toEqual([{ id: 1, loading: true }])
    await refs.read(cards)
    expect(batches).toHaveLength(2)
    expect(refs.of(cards[0])[0].entry.thought).toBe(thoughtOf(1))
  })

  it('ends the session when the node no longer knows it', async () => {
    rhizome.state.features = ['references_batch']
    failWith('/api/fourthought/references', 401)
    const refs = await signedIn()
    await refs.read([{ id: 'a', references: [1] }])
    expect(useSessionStore().status).toBe('anonymous')
  })

  it('asks for a single thought again after a network failure, and keeps any other failure', async () => {
    server.use(http.get(`${NODE}/api/fourthought/reference`, () => HttpResponse.error(), { once: true }))
    const refs = await signedIn()
    const single = asked('/api/fourthought/reference')
    const cards = [{ id: 'a', references: [1, 999999] }]
    await refs.read(cards)
    expect(refs.of(cards[0])).toEqual([{ id: 1, loading: true }, { id: 999999, unavailable: true, reason: 'referenced thought unavailable' }])
    await refs.read(cards)
    expect(single).toHaveLength(3)
    expect(refs.of(cards[0])[0].entry.thought).toBe(thoughtOf(1))
  })

  it('reports a single thought that failed without a message as unavailable without a reason', async () => {
    const refs = await signedIn()
    await useCapabilitiesStore().load()
    vi.spyOn(useRhizome(), 'reference').mockRejectedValue(Object.assign(new Error(''), { kind: 'server' }))
    await refs.read([{ id: 'a', references: [1] }])
    expect(refs.of({ references: [1] })).toEqual([{ id: 1, unavailable: true, reason: '' }])
  })
  it('knows no thought it has not read, and forgets every thought on reset', async () => {
    const refs = await signedIn()
    expect(refs.entryFor(1)).toBeNull()
    await refs.read([{ id: 'a', references: [1] }])
    expect(refs.entryFor(1).thought).toBe(thoughtOf(1))
    refs.reset()
    expect(refs.entryFor(1)).toBeNull()
    expect(refs.references).toEqual({})
  })
})

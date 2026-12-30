import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isProxy } from 'vue'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { useSessionStore } from 'src/stores/session.js'
import { DEFAULT_FILTERS, useFeedStore } from 'src/stores/feed.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function signedIn () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  // Known before the feed asks, so a load's request goes out at once.
  await useCapabilitiesStore().load()
  return useFeedStore()
}

/** Every request whose path is `path`, as the parsed URL. */
function requestsTo (path) {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === path) seen.push(url)
  })
  return seen
}

const params = (url) => Object.fromEntries(url.searchParams)

const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

const offline = (route) => server.use(...rhizome({ [route]: () => HttpResponse.error() }))

describe('useFeedStore', () => {
  it('starts empty with the default filters', () => {
    const feed = useFeedStore()
    expect(feed.filters).toEqual({ q: '', type: '', domain: '', tier: '', source: 'all', speaker: '', speakerName: '', dateStart: '', dateEnd: '', group: '' })
    expect(DEFAULT_FILTERS).toEqual(feed.filters)
    expect(feed.entries).toEqual([])
    expect(feed.nextCursor).toBeNull()
    expect(feed.loading).toBe(false)
    expect(feed.offline).toBe(false)
    expect(feed.error).toBeNull()
    expect(feed.peers).toEqual([])
  })

  describe('load', () => {
    it('never saves a page asked for under a speaker that has since changed', async () => {
      const feed = await signedIn()
      let answer
      const list = useRhizome().list
      vi.spyOn(useRhizome(), 'list').mockImplementation((query) => new Promise((resolve) => {
        answer = () => resolve(list(query))
      }))
      const loading = feed.load()
      await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
      await useSessionStore().login('reader', 'fictional reader password')
      answer()
      await loading
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
    })

    it('never saves a page asked for on a node that has since changed', async () => {
      const feed = await signedIn()
      let answer
      const list = useRhizome().list
      vi.spyOn(useRhizome(), 'list').mockImplementation((query) => new Promise((resolve) => {
        answer = () => resolve(list(query))
      }))
      const loading = feed.load()
      await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
      useSessionStore().nodeUrl = 'https://other.test'
      answer()
      await loading
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
    })

    it('keeps the vote summary each listed entry carries, so its card asks for none', async () => {
      const feed = await signedIn()
      rhizome.state.votes.push({ id: 1, verity: 0.9, valence: 0.4, speaker_id: 'spk-reader' })
      const votes = requestsTo('/api/fourthought/votes')
      await feed.load()
      const summaries = useVoteSummariesStore()
      expect(summaries.get({ id: 1 })).toMatchObject({ aggregate: { count: 1 } })
      expect(summaries.get({ id: 3 })).toMatchObject({ aggregate: null })
      summaries.request(feed.byId[1])
      expect(votes).toEqual([])
    })

    it('loads root thoughts with reply counts and keeps the cursor', async () => {
      const feed = await signedIn()
      const seen = requestsTo('/api/fourthought/list')
      await feed.load()
      expect(params(seen[0])).toEqual({ roots: '1', include_reply_counts: '1', include_origin: '1', include_votes: '1' })
      expect(feed.ids).toEqual([3, 1])
      expect(feed.byId[1]).toMatchObject({ thought: 'The river is rising.', reply_count: 1 })
      expect(feed.entries.map((e) => e.id)).toEqual([3, 1])
      expect(feed.nextCursor).toBe('1')
      expect(feed.loading).toBe(false)
    })

    it('is loading while the request is out', async () => {
      const feed = await signedIn()
      const done = feed.load()
      expect(feed.loading).toBe(true)
      await done
      expect(feed.loading).toBe(false)
    })

    it('applies only the latest of overlapping loads', async () => {
      const feed = await signedIn()
      const releases = []
      vi.spyOn(useRhizome(), 'list').mockImplementation(() => new Promise((resolve) => releases.push(resolve)))
      const first = feed.load()
      const second = feed.load()
      releases[1]({ entries: [{ id: 9 }], next_cursor: 'b' })
      await second
      releases[0]({ entries: [{ id: 8 }], next_cursor: 'a' })
      await first
      expect(feed.ids).toEqual([9])
      expect(feed.nextCursor).toBe('b')
      expect(feed.loading).toBe(false)
    })

    it('drops a superseded failure', async () => {
      const feed = await signedIn()
      const calls = []
      vi.spyOn(useRhizome(), 'list').mockImplementation(() => new Promise((resolve, reject) => calls.push({ resolve, reject })))
      const first = feed.load()
      const second = feed.load()
      calls[1].resolve({ entries: [{ id: 9 }], next_cursor: null })
      await second
      calls[0].reject(new RhizomeError('server', { message: 'late' }))
      await first
      expect(feed.error).toBeNull()
      expect(feed.ids).toEqual([9])
    })

    it('saves the default first page as plain data', async () => {
      const feed = await signedIn()
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T10:00:00Z') })
      await feed.load()
      const saved = await getKV().get(KEYS.feedLastPage)
      expect(isProxy(saved)).toBe(false)
      expect(saved).toEqual({
        speakerId: 'spk-alice',
        nodeUrl: NODE,
        filters: DEFAULT_FILTERS,
        entries: feed.entries.map((e) => ({ ...e })),
        nextCursor: '1',
        savedAt: '2026-12-05T10:00:00.000Z'
      })
    })

    it('does not save while signed out', async () => {
      const feed = useFeedStore()
      await feed.load()
      expect(feed.ids).toEqual([3, 1])
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
    })

    it('does not save a filtered page', async () => {
      const feed = await signedIn()
      await feed.setFilters({ type: 'question' })
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
    })

    it('still shows the page when saving fails', async () => {
      const feed = await signedIn()
      vi.spyOn(getKV(), 'set').mockRejectedValue(new Error('full'))
      await feed.load()
      expect(feed.ids).toEqual([3, 1])
    })

    it('treats a page without a cursor as the last', async () => {
      const feed = await signedIn()
      vi.spyOn(useRhizome(), 'list').mockResolvedValue({ entries: [] })
      await feed.load()
      expect(feed.nextCursor).toBeNull()
    })

    it('expires the session on auth', async () => {
      const feed = await signedIn()
      fail('GET /api/fourthought/list', 401, 'log in')
      await feed.load()
      expect(useSessionStore().status).toBe('anonymous')
      expect(feed.error).toBeNull()
      expect(feed.loading).toBe(false)
    })

    it('reports other errors', async () => {
      const feed = await signedIn()
      fail('GET /api/fourthought/list', 400, 'tier must be one of')
      await feed.load()
      expect(feed.error).toEqual({ kind: 'validation', message: 'tier must be one of' })
      expect(feed.offline).toBe(false)
    })

    it('clears the error and offline state on success', async () => {
      const feed = await signedIn()
      fail('GET /api/fourthought/list', 500, 'boom')
      await feed.load()
      expect(feed.error).not.toBeNull()
      server.resetHandlers()
      feed.offline = true
      await feed.load()
      expect(feed.error).toBeNull()
      expect(feed.offline).toBe(false)
    })

    describe('offline', () => {
      it('shows the saved page', async () => {
        const feed = await signedIn()
        await feed.load()
        offline('GET /api/fourthought/list')
        await feed.setFilters({})
        expect(feed.offline).toBe(true)
        expect(feed.ids).toEqual([3, 1])
        expect(feed.byId[3]).toMatchObject({ thought: 'Will it flood the town?' })
        expect(feed.nextCursor).toBeNull()
        expect(feed.error).toBeNull()
      })

      it('shows nothing when no page was saved', async () => {
        const feed = await signedIn()
        offline('GET /api/fourthought/list')
        await feed.load()
        expect(feed.offline).toBe(true)
        expect(feed.ids).toEqual([])
      })

      it('shows nothing when storage cannot be read', async () => {
        const feed = await signedIn()
        offline('GET /api/fourthought/list')
        vi.spyOn(getKV(), 'get').mockRejectedValue(new Error('broken'))
        await feed.load()
        expect(feed.offline).toBe(true)
        expect(feed.ids).toEqual([])
      })

      it('shows nothing for filters other than the default', async () => {
        const feed = await signedIn()
        await feed.load()
        offline('GET /api/fourthought/list')
        const get = vi.spyOn(getKV(), 'get')
        await feed.setFilters({ type: 'question' })
        expect(feed.offline).toBe(true)
        expect(feed.ids).toEqual([])
        expect(get).not.toHaveBeenCalled()
      })

      it.each([
        ['another speaker', { speakerId: 'spk-reader', nodeUrl: NODE }],
        ['another node', { speakerId: 'spk-alice', nodeUrl: 'https://other.test' }],
        ['no owner', {}]
      ])('shows nothing from %s', async (_, owner) => {
        await getKV().set(KEYS.feedLastPage, { ...owner, entries: [{ id: 7 }], nextCursor: null })
        const feed = await signedIn()
        offline('GET /api/fourthought/list')
        await feed.load()
        expect(feed.offline).toBe(true)
        expect(feed.ids).toEqual([])
      })

      it("never shows one account's page to the next", async () => {
        const session = useSessionStore()
        await session.login('alice', 'correct horse battery')
        const feed = useFeedStore()
        await feed.load()
        session.expire()
        await session.login('reader', 'fictional reader password')
        offline('GET /api/fourthought/list')
        await feed.load()
        expect(feed.offline).toBe(true)
        expect(feed.ids).toEqual([])
      })

      it('shows nothing while signed out', async () => {
        await getKV().set(KEYS.feedLastPage, { speakerId: null, nodeUrl: NODE, entries: [{ id: 7 }] })
        const feed = useFeedStore()
        offline('GET /api/fourthought/list')
        await feed.load()
        expect(feed.ids).toEqual([])
      })

      it('ignores a saved page that a newer load superseded', async () => {
        const feed = await signedIn()
        await getKV().set(KEYS.feedLastPage, { speakerId: 'spk-alice', nodeUrl: NODE, entries: [{ id: 7 }], nextCursor: null })
        let release
        vi.spyOn(getKV(), 'get').mockImplementation(() => new Promise((resolve) => { release = resolve }))
        const list = vi.spyOn(useRhizome(), 'list')
        list.mockRejectedValueOnce(new RhizomeError('network', { message: 'offline' }))
        const first = feed.load()
        await vi.waitFor(() => expect(release).toBeTypeOf('function'))
        await feed.load()
        release({ speakerId: 'spk-alice', nodeUrl: NODE, entries: [{ id: 7 }], nextCursor: null })
        await first
        expect(feed.offline).toBe(false)
        expect(feed.ids).toEqual([3, 1])
      })
    })
  })

  describe('setFilters', () => {
    it('resets the list and cursor, then loads with the new filters', async () => {
      const feed = await signedIn()
      await feed.load()
      const seen = requestsTo('/api/fourthought/list')
      const done = feed.setFilters({ q: 'river', tier: 'local' })
      expect(feed.ids).toEqual([])
      expect(feed.nextCursor).toBeNull()
      await done
      expect(feed.filters).toEqual({ ...DEFAULT_FILTERS, q: 'river', tier: 'local' })
      expect(params(seen[0])).toEqual({ q: 'river', tier: 'local', roots: '1', include_reply_counts: '1', include_origin: '1', include_votes: '1' })
      expect(feed.ids).toEqual([1])
    })

    it('sends type and domain and drops cleared filters', async () => {
      const feed = await signedIn()
      await feed.setFilters({ type: 'question', domain: 'cognicism' })
      const seen = requestsTo('/api/fourthought/list')
      await feed.setFilters({ type: '' })
      expect(params(seen[0])).toEqual({ domain: 'cognicism', roots: '1', include_reply_counts: '1', include_origin: '1', include_votes: '1' })
    })

    it('sends speaker_id for mine', async () => {
      const feed = await signedIn()
      const seen = requestsTo('/api/fourthought/list')
      await feed.setFilters({ source: 'mine' })
      // One person's thoughts include their replies.
      expect(params(seen[0])).toMatchObject({ speaker_id: 'spk-alice' })
      expect(params(seen[0])).not.toHaveProperty('roots')
      expect([...feed.ids].sort()).toEqual([1, 2])
    })

    it('sends speaker_id for a chosen speaker', async () => {
      const feed = await signedIn()
      const seen = requestsTo('/api/fourthought/list')
      await feed.setFilters({ speaker: 'spk-reader', speakerName: 'Reader' })
      expect(params(seen[0])).toMatchObject({ speaker_id: 'spk-reader' })
      expect(params(seen[0])).not.toHaveProperty('roots')
      expect(params(seen[0])).not.toHaveProperty('speakerName')
      expect(feed.ids).toEqual([3])
    })

    it('expires the session for mine without a speaker, sending nothing', async () => {
      const feed = await signedIn()
      const session = useSessionStore()
      session.account = null
      const list = vi.spyOn(useRhizome(), 'list')
      await feed.setFilters({ source: 'mine' })
      expect(list).not.toHaveBeenCalled()
      expect(feed.ids).toEqual([])
      expect(session.status).toBe('anonymous')
      expect(feed.filters.source).toBe('mine')
    })

    describe('peer source', () => {
      const PEER = 'rhizome:peer'
      const stakeId = 'fourthought:stake:peer.test:abc'

      function seedPeer () {
        rhizome.state.peers = [{ node_id: PEER, name: 'Colon Peer', url: 'https://peer.test' }]
        rhizome.state.peerEntries = { [PEER]: [{ stake_id: stakeId, thought: 'Over there.', type: 'statement', speaker_id: 'spk-far' }] }
      }

      it('searches the peer and marks its entries remote', async () => {
        seedPeer()
        server.use(...rhizome({
          'GET /api/rhizome/v1/peers/:node_id/search': ({ request, params: p }) => {
            const query = Object.fromEntries(new URL(request.url).searchParams)
            return HttpResponse.json({
              entries: rhizome.state.peerEntries[p.node_id],
              next_cursor: 'opaque==',
              reply_counts: { [stakeId]: 2 },
              local_names: { [stakeId]: 'Far Speaker' },
              echoed: query
            })
          }
        }))
        const seen = []
        server.events.on('request:start', ({ request }) => seen.push(request.url))
        const feed = await signedIn()
        await feed.setFilters({ source: { peer: PEER }, q: 'over' })
        const url = seen.find((u) => u.includes('/peers/'))
        expect(url).toContain('/api/rhizome/v1/peers/rhizome%3Apeer/search')
        expect(params(new URL(url))).toEqual({ q: 'over', roots: '1', include_reply_counts: '1' })
        expect(feed.ids).toEqual([stakeId])
        expect(feed.byId[stakeId]).toEqual({
          stake_id: stakeId,
          thought: 'Over there.',
          type: 'statement',
          speaker_id: 'spk-far',
          id: stakeId,
          remote: true,
          peer_id: PEER,
          reply_count: 2,
          local_username: 'Far Speaker'
        })
        expect(feed.nextCursor).toBe('opaque==')
      })

      it("narrows the peer's thoughts to one of its speakers", async () => {
        seedPeer()
        const seen = []
        server.events.on('request:start', ({ request }) => seen.push(request.url))
        const feed = await signedIn()
        await feed.setFilters({ source: { peer: PEER }, speaker: 'spk-far', speakerName: 'Far' })
        const url = seen.find((u) => u.includes('/peers/'))
        expect(params(new URL(url))).toEqual({ speaker_id: 'spk-far', include_reply_counts: '1' })
      })

      it('defaults the reply count to 0', async () => {
        seedPeer()
        const feed = await signedIn()
        await feed.setFilters({ source: { peer: PEER } })
        expect(feed.byId[stakeId]).toMatchObject({ reply_count: 0, local_username: undefined })
      })

      it.each([
        [404, 'peer is not approved', 'notFound'],
        [403, 'admin surface disabled', 'forbidden'],
        [502, 'peer unreachable', 'server']
      ])('reports %i and keeps the source', async (status, message, kind) => {
        const feed = await signedIn()
        fail('GET /api/rhizome/v1/peers/:node_id/search', status, message)
        const lists = requestsTo('/api/fourthought/list')
        await feed.setFilters({ source: { peer: 'peer-1' } })
        expect(feed.error).toEqual({ kind, message })
        expect(feed.filters.source).toEqual({ peer: 'peer-1' })
        expect(feed.ids).toEqual([])
        expect(lists).toEqual([])
      })

      it('does not save a peer page', async () => {
        const feed = await signedIn()
        await feed.setFilters({ source: { peer: 'peer-1' } })
        expect(feed.ids).toEqual(['fourthought:stake:peer.test:101'])
        expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
      })
    })
  })

  describe('loadMore', () => {
    it('sends the cursor unchanged and appends new entries only', async () => {
      const feed = await signedIn()
      await feed.setFilters({ q: 'i' })
      expect(feed.ids).toEqual([3, 1])
      feed.nextCursor = 'cursor/with+base64=='
      const list = vi.spyOn(useRhizome(), 'list').mockResolvedValue({
        entries: [{ id: 1, thought: 'dup' }, { id: 7, thought: 'Older.' }],
        next_cursor: 'next=='
      })
      await feed.loadMore()
      expect(list).toHaveBeenCalledWith({ q: 'i', roots: 1, cursor: 'cursor/with+base64==', include_votes: 1 })
      expect(feed.ids).toEqual([3, 1, 7])
      expect(feed.byId[1].thought).toBe('The river is rising.')
      expect(feed.nextCursor).toBe('next==')
    })

    it('reaches the end through the fake node', async () => {
      const feed = await signedIn()
      await feed.load()
      const seen = requestsTo('/api/fourthought/list')
      await feed.loadMore()
      expect(params(seen[0])).toMatchObject({ cursor: '1', roots: '1' })
      expect(feed.ids).toEqual([3, 1])
      expect(feed.nextCursor).toBeNull()
    })

    it('does nothing without a cursor', async () => {
      const feed = await signedIn()
      const list = vi.spyOn(useRhizome(), 'list')
      await feed.loadMore()
      expect(list).not.toHaveBeenCalled()
    })

    it('does nothing while a load runs', async () => {
      const feed = await signedIn()
      await feed.load()
      const pending = feed.load()
      const list = vi.spyOn(useRhizome(), 'list')
      await feed.loadMore()
      expect(list).not.toHaveBeenCalled()
      await pending
    })

    it('runs one at a time', async () => {
      const feed = await signedIn()
      await feed.load()
      const list = vi.spyOn(useRhizome(), 'list')
      const first = feed.loadMore()
      expect(feed.loadingMore).toBe(true)
      await feed.loadMore()
      await first
      expect(list).toHaveBeenCalledTimes(1)
      expect(feed.loadingMore).toBe(false)
    })

    it('pages a peer source', async () => {
      const feed = await signedIn()
      await feed.setFilters({ source: { peer: 'peer-1' } })
      feed.nextCursor = 'p2'
      const search = vi.spyOn(useRhizome(), 'peerSearch').mockResolvedValue({ entries: [{ stake_id: 's2' }] })
      await feed.loadMore()
      expect(search).toHaveBeenCalledWith('peer-1', { roots: 1, include_reply_counts: 1, cursor: 'p2' })
      expect(feed.ids).toEqual(['fourthought:stake:peer.test:101', 's2'])
      expect(feed.nextCursor).toBeNull()
    })

    it('keeps the entries and reports an error', async () => {
      const feed = await signedIn()
      await feed.load()
      fail('GET /api/fourthought/list', 500, 'boom')
      await feed.loadMore()
      expect(feed.ids).toEqual([3, 1])
      expect(feed.nextCursor).toBe('1')
      expect(feed.error).toEqual({ kind: 'server', message: 'boom' })
      expect(feed.loadingMore).toBe(false)
    })

    it('expires the session on auth', async () => {
      const feed = await signedIn()
      await feed.load()
      fail('GET /api/fourthought/list', 401, 'log in')
      await feed.loadMore()
      expect(useSessionStore().status).toBe('anonymous')
      expect(feed.error).toBeNull()
    })

    it('drops a page that a new load superseded', async () => {
      const feed = await signedIn()
      await feed.load()
      let release
      vi.spyOn(useRhizome(), 'list')
        .mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      const more = feed.loadMore()
      const fresh = feed.setFilters({ q: 'river' })
      release({ entries: [{ id: 42 }], next_cursor: 'x' })
      await Promise.all([more, fresh])
      expect(feed.ids).toEqual([1])
    })

    it('drops a failure that a new load superseded', async () => {
      const feed = await signedIn()
      await feed.load()
      let reject
      vi.spyOn(useRhizome(), 'list')
        .mockImplementationOnce(() => new Promise((resolve, no) => { reject = no }))
      const more = feed.loadMore()
      const fresh = feed.load()
      reject(new RhizomeError('server', { message: 'late' }))
      await Promise.all([more, fresh])
      expect(feed.error).toBeNull()
    })
  })

  describe('retry', () => {
    it('reloads the first page after a failed load', async () => {
      const feed = await signedIn()
      fail('GET /api/fourthought/list', 500, 'boom')
      await feed.load()
      server.resetHandlers()
      const seen = requestsTo('/api/fourthought/list')
      await feed.retry()
      expect(params(seen[0])).not.toHaveProperty('cursor')
      expect(feed.ids).toEqual([3, 1])
      expect(feed.error).toBeNull()
    })

    it('fetches the next page again after a failed loadMore', async () => {
      const feed = await signedIn()
      await feed.load()
      fail('GET /api/fourthought/list', 500, 'boom')
      await feed.loadMore()
      server.resetHandlers()
      const seen = requestsTo('/api/fourthought/list')
      await feed.retry()
      expect(params(seen[0])).toMatchObject({ cursor: '1' })
      expect(feed.ids).toEqual([3, 1])
      expect(feed.error).toBeNull()
      expect(feed.nextCursor).toBeNull()
    })

    it('reloads after a failed loadMore that a load superseded', async () => {
      const feed = await signedIn()
      await feed.load()
      fail('GET /api/fourthought/list', 500, 'boom')
      await feed.loadMore()
      await feed.load()
      expect(feed.error).toEqual({ kind: 'server', message: 'boom' })
      server.resetHandlers()
      const seen = requestsTo('/api/fourthought/list')
      await feed.retry()
      expect(params(seen[0])).not.toHaveProperty('cursor')
    })
  })

  describe('upsert', () => {
    it('replaces an entry in place', async () => {
      const feed = await signedIn()
      await feed.load()
      feed.upsert({ id: 1, thought: 'Edited.' })
      expect(feed.ids).toEqual([3, 1])
      expect(feed.byId[1]).toEqual({ id: 1, thought: 'Edited.' })
    })

    it('prepends a new entry', async () => {
      const feed = await signedIn()
      await feed.load()
      feed.upsert({ id: 10, thought: 'New.' })
      expect(feed.ids).toEqual([10, 3, 1])
    })
  })

  describe('reset', () => {
    it('restores the initial state', async () => {
      const feed = await signedIn()
      await feed.loadPeers()
      await feed.setFilters({ q: 'r', source: 'mine' })
      feed.offline = true
      feed.error = { kind: 'server', message: 'x' }
      feed.loadingMore = true
      feed.reset()
      expect(feed.filters).toEqual(DEFAULT_FILTERS)
      expect(feed.ids).toEqual([])
      expect(feed.byId).toEqual({})
      expect(feed.nextCursor).toBeNull()
      expect(feed.loading).toBe(false)
      expect(feed.loadingMore).toBe(false)
      expect(feed.offline).toBe(false)
      expect(feed.error).toBeNull()
      expect(feed.peers).toEqual([])
    })

    it('drops a load answered after it', async () => {
      const feed = await signedIn()
      let release
      vi.spyOn(useRhizome(), 'list').mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      const pending = feed.load()
      feed.reset()
      release({ entries: [{ id: 9 }], next_cursor: 'c' })
      await pending
      expect(feed.ids).toEqual([])
      expect(feed.loading).toBe(false)
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
    })

    it('drops a loadMore answered after it, and lets a new one run', async () => {
      const feed = await signedIn()
      await feed.load()
      let release
      vi.spyOn(useRhizome(), 'list').mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      const pending = feed.loadMore()
      feed.reset()
      await feed.load()
      const more = feed.loadMore()
      expect(feed.loadingMore).toBe(true)
      release({ entries: [{ id: 42 }], next_cursor: 'x' })
      await pending
      expect(feed.loadingMore).toBe(true)
      await more
      expect(feed.ids).toEqual([3, 1])
      expect(feed.loadingMore).toBe(false)
    })

    it('drops peers answered after it', async () => {
      const feed = await signedIn()
      let release
      vi.spyOn(useRhizome(), 'peers').mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      const pending = feed.loadPeers()
      feed.reset()
      release({ peers: [{ node_id: 'old' }] })
      await pending
      expect(feed.peers).toEqual([])
    })

    it('drops a peer auth failure answered after it', async () => {
      const feed = await signedIn()
      let reject
      vi.spyOn(useRhizome(), 'peers').mockImplementationOnce(() => new Promise((resolve, no) => { reject = no }))
      const pending = feed.loadPeers()
      feed.reset()
      reject(new RhizomeError('auth', { message: 'gone' }))
      await pending
      expect(useSessionStore().status).toBe('authenticated')
    })
  })

  describe('loadPeers', () => {
    it('stores the peers', async () => {
      const feed = await signedIn()
      await feed.loadPeers()
      expect(feed.peers).toEqual([{ node_id: 'peer-1', name: 'Peer One', url: 'https://peer.test' }])
    })

    it('treats a missing list as none', async () => {
      const feed = await signedIn()
      vi.spyOn(useRhizome(), 'peers').mockResolvedValue({})
      await feed.loadPeers()
      expect(feed.peers).toEqual([])
    })

    it.each([[403, 'admin surface disabled'], [404, 'not found'], [500, 'boom']])('has none on %i', async (status, message) => {
      const feed = await signedIn()
      feed.peers = [{ node_id: 'old' }]
      fail('GET /api/rhizome/v1/peers', status, message)
      await feed.loadPeers()
      expect(feed.peers).toEqual([])
      expect(feed.error).toBeNull()
      expect(useSessionStore().status).toBe('authenticated')
    })

    it('expires the session on auth', async () => {
      const feed = await signedIn()
      fail('GET /api/rhizome/v1/peers', 401, 'log in')
      await feed.loadPeers()
      expect(useSessionStore().status).toBe('anonymous')
    })
  })
})

describe('collect', () => {
  it('reads every page the filters match, leaving the shown list alone', async () => {
    const { useFeedStore } = await import('src/stores/feed.js')
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    rhizome.signIn('alice')
    await useSessionStore().init()
    const feed = useFeedStore()
    const shown = feed.ids.slice()
    const all = rhizome.state.entries.filter((e) => e.reply_to === null)
    const { entries, complete } = await feed.collect()
    expect(complete).toBe(true)
    expect(entries.map((e) => e.id).sort()).toEqual(all.map((e) => e.id).sort())
    expect(feed.ids).toEqual(shown)
  })
})

describe('collect on a node that exports', () => {
  it('asks the node for the CSV of every match, in one request', async () => {
    const { useFeedStore } = await import('src/stores/feed.js')
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    rhizome.state.features = ['export_scope']
    rhizome.signIn('alice')
    await useSessionStore().init()
    const feed = useFeedStore()
    feed.filters.type = 'question'
    const result = await feed.collect()
    expect(result.complete).toBe(true)
    expect(result.csv.startsWith('id,thought')).toBe(true)
    expect(rhizome.state.exports).toEqual([expect.objectContaining({ scope: 'all', type: 'question', roots: '1', order: 'desc' })])
  })
})

describe('timeline', () => {
  it('asks for whole days and reads the range of the source', async () => {
    const { useFeedStore } = await import('src/stores/feed.js')
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    rhizome.signIn('alice')
    await useSessionStore().init()
    const feed = useFeedStore()
    await feed.setFilters({ dateStart: '2026-12-02', dateEnd: '2026-12-02' })
    expect(feed.entries.map((e) => e.timestamp.slice(0, 10))).toEqual(['2026-12-02'].slice(0, feed.entries.length))
    await feed.loadRange()
    expect(feed.range.min <= feed.range.max).toBe(true)
  })
})

describe('new thoughts', () => {
  // A thought staked on the node after the list loaded, as someone else would.
  function stakeElsewhere (thought) {
    const top = rhizome.state.entries.reduce((a, b) => (a.id > b.id ? a : b))
    const entry = { ...top, id: Math.max(...rhizome.state.entries.map((e) => e.id)) + 1, thought, reply_to: null, timestamp: new Date().toISOString() }
    rhizome.state.entries.push(entry)
    return entry
  }

  it('keeps newer thoughts waiting, then puts them on top', async () => {
    const feed = await signedIn()
    await feed.load()
    const before = [...feed.ids]
    await feed.checkNew()
    expect(feed.waiting).toEqual([])

    const one = stakeElsewhere('First news.')
    const two = stakeElsewhere('Second news.')
    await feed.checkNew()
    expect(feed.waiting.map((e) => e.id)).toEqual([two.id, one.id])
    expect(feed.waitingMore).toBe(false)
    expect(feed.ids).toEqual(before)

    await feed.showNew()
    expect(feed.ids).toEqual([two.id, one.id, ...before])
    expect(feed.waiting).toEqual([])
  })

  it('asks for activity order where the node has it, and moves up a thread a reply revived', async () => {
    rhizome.state.features = ['activity_order']
    const feed = await signedIn()
    const list = vi.spyOn(useRhizome(), 'list')
    const a = { id: 1, last_activity: '2026-01-03T00:00:00Z' }
    const b = { id: 2, last_activity: '2026-01-02T00:00:00Z' }
    list.mockResolvedValueOnce({ entries: [a, b], next_cursor: null })
    await feed.load()
    expect(list.mock.calls[0][0]).toMatchObject({ roots: 1, sort: 'activity' })

    const revived = { ...b, last_activity: '2026-01-04T00:00:00Z', last_reply_at: '2026-01-04T00:00:00Z' }
    list.mockResolvedValueOnce({ entries: [revived, a], next_cursor: null })
    await feed.checkNew()
    expect(feed.waiting).toEqual([revived])
    expect(feed.waitingMore).toBe(false)

    await feed.showNew()
    expect(feed.ids).toEqual([2, 1])
    expect(feed.byId[2]).toEqual(revived)
  })

  it('keeps time order where the node lacks activity order', async () => {
    const feed = await signedIn()
    const list = vi.spyOn(useRhizome(), 'list').mockResolvedValue({ entries: [], next_cursor: null })
    await feed.load()
    expect(list.mock.calls[0][0]).not.toHaveProperty('sort')
  })

  it('forgets waiting thoughts when the list loads again', async () => {
    const feed = await signedIn()
    await feed.load()
    stakeElsewhere('News.')
    await feed.checkNew()
    expect(feed.waiting).toHaveLength(1)
    await feed.setFilters({ type: 'question' })
    expect(feed.waiting).toEqual([])
  })

  it('loads afresh when the whole first page is new', async () => {
    const feed = await signedIn()
    await feed.load()
    const seen = new Set(feed.ids)
    server.use(...rhizome({
      'GET /api/fourthought/list': () => HttpResponse.json({ entries: [{ ...rhizome.state.entries[0], id: 900, reply_to: null }], next_cursor: null })
    }))
    await feed.checkNew()
    expect(feed.waitingMore).toBe(true)
    expect(feed.waiting.map((e) => e.id)).toEqual([900])
    await feed.showNew()
    expect(feed.ids).toEqual([900])
    expect(seen.has(900)).toBe(false)
  })

  it('does not check a peer\'s search, or while offline', async () => {
    const feed = await signedIn()
    await feed.load()
    const asked = requestsTo('/api/fourthought/list')
    feed.offline = true
    await feed.checkNew()
    feed.offline = false
    feed.filters = { ...feed.filters, source: { peer: 'peer-1' } }
    await feed.checkNew()
    expect(asked).toHaveLength(0)
  })
})

describe('the line above what was read before', () => {
  const at = (day) => `2026-01-0${day}T00:00:00Z`
  const thought = (id, day) => ({ id, last_activity: at(day) })
  const answer = (entries, next_cursor = null) => ({ entries, next_cursor })

  async function listing (...pages) {
    rhizome.state.features = ['activity_order']
    const feed = await signedIn()
    const list = vi.spyOn(useRhizome(), 'list')
    for (const page of pages) list.mockResolvedValueOnce(page)
    await feed.load()
    return feed
  }

  it('is above the first thought read before, and moves up with each batch', async () => {
    const [one, two, three, four] = [thought(1, 1), thought(2, 2), thought(3, 3), thought(4, 4)]
    const feed = await listing(answer([two, one]), answer([three, two, one]), answer([four, three, two, one]))
    expect(feed.firstRead).toBeNull()
    await feed.checkNew()
    expect(feed.firstRead).toBeNull()
    await feed.showNew()
    expect(feed.firstRead).toBe(2)
    await feed.checkNew()
    expect(feed.firstRead).toBe(2)
    await feed.showNew()
    expect(feed.firstRead).toBe(3)
  })

  it('counts a thought a reply moved up as new', async () => {
    const feed = await listing(answer([thought(3, 3), thought(2, 2), thought(1, 1)]), answer([thought(2, 4), thought(3, 3), thought(1, 1)]))
    await feed.checkNew()
    await feed.showNew()
    expect(feed.ids).toEqual([2, 3, 1])
    expect(feed.firstRead).toBe(3)
  })

  it('stays put when the reader replies to the thought under it', async () => {
    const feed = await listing(answer([thought(2, 2), thought(1, 1)]), answer([thought(3, 3), thought(2, 2)]))
    await feed.checkNew()
    await feed.showNew()
    feed.upsert(thought(2, 5))
    expect(feed.firstRead).toBe(2)
    feed.upsert(thought(3, 6))
    expect(feed.firstRead).toBe(2)
  })

  it('comes with the page that reaches what was read, when more is new than one page', async () => {
    const page = answer([thought(9, 9), thought(8, 8)], 'c2')
    const feed = await listing(answer([thought(2, 2), thought(1, 1)]), page, page, answer([thought(7, 7), thought(2, 2), thought(1, 1)]))
    await feed.checkNew()
    expect(feed.waitingMore).toBe(true)
    await feed.showNew()
    expect(feed.firstRead).toBeNull()
    await feed.loadMore()
    expect(feed.ids).toEqual([9, 8, 7, 2, 1])
    expect(feed.firstRead).toBe(2)
  })

  it('goes with other filters, and with a reset', async () => {
    const pages = [answer([thought(1, 1)]), answer([thought(2, 2), thought(1, 1)])]
    const feed = await listing(...pages, pages[1])
    await feed.checkNew()
    await feed.showNew()
    expect(feed.firstRead).toBe(1)
    await feed.setFilters({ type: 'question' })
    expect(feed.ids).toEqual([2, 1])
    expect(feed.firstRead).toBeNull()
    feed.reset()
    expect(feed.firstRead).toBeNull()
  })
})

describe('checking for new thoughts', () => {
  it('shares one check between calls made while it is out', async () => {
    const feed = await signedIn()
    await feed.load()
    const asked = requestsTo('/api/fourthought/list')
    await Promise.all([feed.checkNew(), feed.checkNew()])
    expect(asked).toHaveLength(1)
  })

  it('shows the first page at once when the list is empty, and nothing when the page is empty too', async () => {
    const feed = await signedIn()
    const list = vi.spyOn(useRhizome(), 'list').mockResolvedValueOnce({ entries: [], next_cursor: null })
    await feed.checkNew()
    expect(feed.ids).toEqual([])
    expect(feed.waiting).toEqual([])
    list.mockResolvedValueOnce({ entries: [{ id: 1 }, { id: 2 }], next_cursor: 'c2' })
    await feed.checkNew()
    expect(feed.ids).toEqual([1, 2])
    expect(feed.nextCursor).toBe('c2')
    expect(feed.waiting).toEqual([])
  })

  it('drops a check answered after a reset', async () => {
    const feed = await signedIn()
    await feed.load()
    let answer
    vi.spyOn(useRhizome(), 'list').mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    const checking = feed.checkNew()
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    feed.reset()
    answer({ entries: [{ id: 900 }], next_cursor: null })
    await checking
    expect(feed.ids).toEqual([])
    expect(feed.waiting).toEqual([])
  })

  it('keeps the list as it is when the check fails', async () => {
    const feed = await signedIn()
    await feed.load()
    const shown = [...feed.ids]
    fail('GET /api/fourthought/list', 500, 'boom')
    await expect(feed.checkNew()).resolves.toBeUndefined()
    expect(feed.ids).toEqual(shown)
    expect(feed.waiting).toEqual([])
    expect(feed.error).toBeNull()
  })
})

describe('collecting every match', () => {
  it('collects nothing for a group with no members on a node that exports', async () => {
    rhizome.state.features = ['export_scope']
    rhizome.state.speakerGroups.alice = [{ id: 'group:p', name: 'Peers', speakers: ['speaker:peer-1:src-carol'] }]
    const feed = await signedIn()
    const exports = requestsTo('/api/fourthought/export.csv')
    feed.filters.group = 'group:p'
    expect(await feed.collect()).toEqual({ entries: [], complete: true })
    expect(exports).toHaveLength(0)
  })

  it('collects each thought once when pages overlap', async () => {
    const feed = await signedIn()
    vi.spyOn(useRhizome(), 'list')
      .mockResolvedValueOnce({ entries: [{ id: 1 }, { id: 2 }], next_cursor: 'c2' })
      .mockResolvedValueOnce({ entries: [{ id: '2' }, { id: 3 }], next_cursor: null })
    const { entries, complete } = await feed.collect()
    expect(entries.map((e) => e.id)).toEqual([1, 2, 3])
    expect(complete).toBe(true)
  })

  it('stops after the most pages it may read, and says the list is incomplete', async () => {
    const feed = await signedIn()
    const list = vi.spyOn(useRhizome(), 'list').mockResolvedValue({ entries: [{ id: 1 }], next_cursor: 'more' })
    const { entries, complete } = await feed.collect({ maxPages: 2 })
    expect(entries.map((e) => e.id)).toEqual([1])
    expect(complete).toBe(false)
    expect(list).toHaveBeenCalledTimes(2)
  })
})

describe('the timeline range', () => {
  const CONTEXT = `${NODE}/api/rhizome/v1/peers/:node_id/context`

  it("reads a peer's range from its context", async () => {
    server.use(http.get(CONTEXT, ({ params }) => HttpResponse.json({ range: params.node_id === 'peer-1' ? { min: '2026-01-01', max: '2026-02-01' } : null })))
    const feed = await signedIn()
    feed.filters = { ...feed.filters, source: { peer: 'peer-1' } }
    await feed.loadRange()
    expect(feed.range).toEqual({ min: '2026-01-01', max: '2026-02-01' })
  })

  it('has no range when the node gives only one end', async () => {
    const feed = await signedIn()
    server.use(http.get(`${NODE}/api/fourthought/range`, () => HttpResponse.json({ min: '2026-01-01' }), { once: true }))
    await feed.loadRange()
    expect(feed.range).toBeNull()
  })

  it('has no range when it cannot be read', async () => {
    const feed = await signedIn()
    await feed.loadRange()
    expect(feed.range).not.toBeNull()
    fail('GET /api/fourthought/range', 500, 'boom')
    await feed.loadRange()
    expect(feed.range).toBeNull()
  })

  it('keeps only the latest read, whichever answers first', async () => {
    const feed = await signedIn()
    const answers = []
    server.use(http.get(`${NODE}/api/fourthought/range`, () => new Promise((resolve) => answers.push(resolve))))
    const first = feed.loadRange()
    const second = feed.loadRange()
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1](HttpResponse.json({ min: '2026-03-01', max: '2026-03-31' }))
    await second
    answers[0](HttpResponse.json({ min: '2026-01-01', max: '2026-01-31' }))
    await first
    expect(feed.range).toEqual({ min: '2026-03-01', max: '2026-03-31' })
    const third = feed.loadRange()
    const fourth = feed.loadRange()
    await vi.waitFor(() => expect(answers).toHaveLength(4))
    answers[3](HttpResponse.json({ min: '2026-04-01', max: '2026-04-30' }))
    await fourth
    answers[2](HttpResponse.json({ error: 'boom' }, { status: 500 }))
    await third
    expect(feed.range).toEqual({ min: '2026-04-01', max: '2026-04-30' })
    const fifth = feed.loadRange()
    const sixth = feed.loadRange()
    await vi.waitFor(() => expect(answers).toHaveLength(6))
    answers[5](HttpResponse.json({ min: '2026-05-01', max: '2026-05-31' }))
    await sixth
    answers[4](HttpResponse.json({ min: '2026-01-01', max: '2026-01-31' }))
    await fifth
    expect(feed.range).toEqual({ min: '2026-05-01', max: '2026-05-31' })
  })
})

describe('search by meaning', () => {
  // Three roots: one near in meaning and holding the word, one holding the
  // word but farther in meaning, one only near in meaning.
  function seed () {
    const base = rhizome.state.entries[0]
    const at = (id, thought) => ({ ...base, id, thought, reply_to: null, references: [], timestamp: `2026-12-1${id - 10}T12:00:00` })
    rhizome.state.entries = [
      at(11, 'Rain will flood the valley.'),
      at(12, 'The flood map is out.'),
      at(13, 'Heavy rain on the hills.'),
      { ...at(14, 'Will it hold?'), reply_to: 11 }
    ]
  }

  it('shows the nearest thoughts first, then those holding the words', async () => {
    rhizome.state.features = ['semantic_search', 'feed_search']
    seed()
    const feed = await signedIn()
    await feed.setFilters({ q: 'flood', tier: 'local' })
    // 11 is nearest; 12 and 13 fall too far behind it, and only 12 holds the word.
    expect(feed.ids).toEqual([11, 12])
    expect(rhizome.state.searches[0]).toMatchObject({
      q: 'flood', tier: 'local', roots: '1', include_reply_counts: '1', include_origin: '1', include_votes: '1'
    })
    expect(feed.byId[11]).toMatchObject({ reply_count: 1, stake_id: expect.any(String) })
  })

  it('goes on with the thoughts holding the words', async () => {
    rhizome.state.features = ['semantic_search', 'feed_search']
    seed()
    const feed = await signedIn()
    const list = vi.spyOn(useRhizome(), 'list')
    list.mockResolvedValueOnce({ entries: [rhizome.state.entries[0]], next_cursor: '11' })
    list.mockResolvedValueOnce({ entries: [rhizome.state.entries[0], rhizome.state.entries[1]], next_cursor: null })
    await feed.setFilters({ q: 'flood' })
    expect(feed.ids).toEqual([11])
    expect(feed.nextCursor).toBe('11')
    await feed.loadMore()
    expect(list.mock.calls[1][0]).toMatchObject({ q: 'flood', cursor: '11' })
    expect(feed.ids).toEqual([11, 12])
    expect(rhizome.state.searches).toHaveLength(1)
  })

  it('finds the words alone where the node cannot search a feed by meaning', async () => {
    rhizome.state.features = ['semantic_search']
    seed()
    const feed = await signedIn()
    await feed.setFilters({ q: 'flood' })
    expect(rhizome.state.searches).toEqual([])
    expect(feed.ids).toEqual([12, 11])
  })

  it('finds the words alone when the model is not answering', async () => {
    rhizome.state.features = ['semantic_search', 'feed_search']
    rhizome.state.searchDown = true
    seed()
    const feed = await signedIn()
    await feed.setFilters({ q: 'flood' })
    expect(rhizome.state.searches).toHaveLength(1)
    expect(feed.ids).toEqual([12, 11])
    expect(feed.error).toBeNull()
  })

  it('finds the words alone when nothing is near in meaning', async () => {
    rhizome.state.features = ['semantic_search', 'feed_search']
    seed()
    const feed = await signedIn()
    const search = vi.spyOn(useRhizome(), 'search').mockResolvedValueOnce({}).mockResolvedValueOnce({ entries: [{ id: 13, score: 0 }] })
    await feed.setFilters({ q: 'flood' })
    expect(feed.ids).toEqual([12, 11])
    await feed.setFilters({ q: 'rain' })
    expect(feed.ids).toEqual([13, 11])
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('asks a peer for the words, as before', async () => {
    rhizome.state.features = ['semantic_search', 'feed_search']
    const feed = await signedIn()
    await feed.setFilters({ source: { peer: 'rhizome:peer' }, q: 'flood' }).catch(() => {})
    expect(rhizome.state.searches).toEqual([])
  })
})

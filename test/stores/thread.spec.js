import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useSessionStore } from 'src/stores/session.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import { buildTree, latestVoters, useThreadStore } from 'src/stores/thread.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useFeedReferencesStore } from 'src/stores/feed-references.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'
import { flushPromises } from '@vue/test-utils'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const PEER = 'rhizome:peer'
const REMOTE = 'fourthought:stake:peer.test:7'

async function signedIn (login = 'alice') {
  rhizome.signIn(login)
  await useSessionStore().init()
  return useThreadStore()
}

/** Every request whose path is `path`, as `{ params, body }`. */
function requestsTo (path) {
  const seen = []
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname !== path) return
    const body = request.method === 'GET' ? null : await request.clone().json()
    seen.push({ params: Object.fromEntries(url.searchParams), body })
  })
  return seen
}

const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

const offline = (route) => server.use(...rhizome({ [route]: () => HttpResponse.error() }))

/** Responses held until each gate's `release()` is called, keyed like `answers`. */
function holdAll (answers) {
  const gates = {}
  const overrides = {}
  for (const [route, answer] of Object.entries(answers)) {
    gates[route] = {}
    overrides[route] = (info) => new Promise((resolve) => {
      gates[route].release = () => resolve(answer(info))
    })
  }
  server.use(...rhizome(overrides))
  return gates
}

const held = (route, answer) => holdAll({ [route]: answer })[route]

function addRemoteThread () {
  const base = { type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.5, valence: 0, references: [], speaker_id: 'spk-peer', username: 'Peer' }
  rhizome.state.entries.push(
    { ...base, id: REMOTE, thought: 'Remote root.', reply_to: null, timestamp: '2026-12-01T10:00:00Z' },
    { ...base, id: 'fourthought:stake:peer.test:8', thought: 'Remote reply.', reply_to: REMOTE, timestamp: '2026-12-01T11:00:00Z' }
  )
}

const node = (id, reply_to, timestamp) => ({ id, reply_to, timestamp })
const ids = (tree) => tree.map(({ entry, children }) => children.length ? [entry.id, ids(children)] : entry.id)

describe('buildTree', () => {
  it('nests replies, puts orphans at the root, and sorts siblings by time then id', () => {
    const tree = buildTree([
      node(4, 1, '2026-12-01T13:00:00Z'),
      node(1, null, '2026-12-01T10:00:00Z'),
      node(2, 1, '2026-12-01T12:00:00Z'),
      node('fourthought:stake:b', 2, '2026-12-01T14:00:00Z'),
      node('fourthought:stake:a', '2', '2026-12-01T14:00:00Z'),
      node(9, 99, '2026-12-01T09:00:00Z'),
      node(5, undefined, '2026-12-01T11:00:00Z')
    ])
    expect(ids(tree)).toEqual([9, [1, [[2, ['fourthought:stake:a', 'fourthought:stake:b']], 4]], 5])
  })

  it('keeps a node that replies to itself at the root', () => {
    expect(ids(buildTree([node(1, 1, 'x')]))).toEqual([1])
  })

  it('returns an empty list for no nodes', () => {
    expect(buildTree([])).toEqual([])
  })
})

describe('useThreadStore', () => {
  it('starts empty', () => {
    const thread = useThreadStore()
    expect(thread).toMatchObject({ rootId: null, focusId: null, peerId: null, loading: false, nodes: {}, tree: [], votes: {}, references: {}, error: null })
  })

  describe('open', () => {
    it('loads the thread, its tree and the focus votes', async () => {
      const thread = await signedIn()
      const threads = requestsTo('/api/fourthought/thread')
      const votes = requestsTo('/api/fourthought/votes')
      const loading = thread.open('2')
      expect(thread.loading).toBe(true)
      await loading
      expect(thread.loading).toBe(false)
      expect(threads[0].params).toEqual({ id: '2', include_origin: '1' })
      expect(thread.rootId).toBe(1)
      expect(thread.focusId).toBe(2)
      expect(Object.keys(thread.nodes)).toEqual(['1', '2'])
      expect(ids(thread.tree)).toEqual([[1, [2]]])
      expect(votes.map((r) => r.params)).toEqual([{ id: '2' }])
      expect(thread.votes['2']).toMatchObject({ original: { verity: 0.5, valence: 0 }, aggregate: null, iris: null })
      expect(thread.error).toBeNull()
    })

    it('lists who voted on the focus from its replies', async () => {
      rhizome.state.votes.push(
        { id: 2, verity: 0.9, valence: 0.4, speaker_id: 'spk-reader', username: 'Reader' },
        { id: 1, verity: 0.1, valence: 0, speaker_id: 'spk-reader', username: 'Reader' }
      )
      const thread = await signedIn()
      const lists = requestsTo('/api/fourthought/list')
      await thread.open('2')
      expect(lists[0].params).toMatchObject({ reply_to: '2', limit: '500' })
      expect(thread.voters['2']).toEqual([expect.objectContaining({ speakerId: 'spk-reader', name: 'Reader', verity: 0.9, valence: 0.4 })])
    })

    it("asks for no voter list on a peer's thread", async () => {
      addRemoteThread()
      const thread = await signedIn()
      const lists = requestsTo('/api/fourthought/list')
      await thread.open(REMOTE, PEER)
      expect(lists).toEqual([])
      expect(thread.voters).toEqual({})
    })

    it('Review Focus 5: sends peer_id on /thread and marks the nodes remote', async () => {
      addRemoteThread()
      const thread = await signedIn()
      const threads = requestsTo('/api/fourthought/thread')
      const votes = requestsTo('/api/fourthought/votes')
      await thread.open(REMOTE, PEER)
      expect(threads[0].params).toEqual({ id: REMOTE, peer_id: PEER, include_origin: '1' })
      expect(votes[0].params).toEqual({ id: REMOTE, peer_id: PEER })
      expect(thread.peerId).toBe(PEER)
      expect(thread.nodes[REMOTE]).toMatchObject({ remote: true, peer_id: PEER })
    })

    it('loads each referenced thought once, with the peer', async () => {
      addRemoteThread()
      rhizome.state.entries[3].references = [1, 404]
      rhizome.state.entries[4].references = [1]
      const thread = await signedIn()
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open(REMOTE, PEER)
      expect(refs.map((r) => r.params)).toEqual([{ id: '1', peer_id: PEER }, { id: '404', peer_id: PEER }])
      expect(thread.references['1'].entry).toMatchObject({ thought: 'The river is rising.' })
      expect(thread.references['404']).toMatchObject({ unavailable: true, reason: expect.any(String) })
    })

    it('takes a referenced thought already in the thread from it, as Rhizome does', async () => {
      rhizome.state.entries[1].references = [1]
      const thread = await signedIn()
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open('2')
      expect(refs).toEqual([])
      expect(thread.references['1'].entry).toMatchObject({ thought: 'The river is rising.' })
    })

    it('keeps the references read for the next thread from the same node, and asks again for another node', async () => {
      rhizome.state.entries[2].references = [404]
      const thread = await signedIn()
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open('3')
      await thread.open('1')
      await thread.open('3')
      expect(refs).toHaveLength(1)
      expect(thread.references['404']).toMatchObject({ unavailable: true })
      thread.reset()
      await thread.open('3')
      expect(refs).toHaveLength(2)
    })

    it('takes a referenced thought from the feed instead of asking', async () => {
      rhizome.state.entries[2].references = [1]
      const thread = await signedIn()
      useFeedStore().byId['1'] = { id: 1, thought: 'From the feed.', type: 'statement' }
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open('3')
      expect(refs).toEqual([])
      expect(thread.references['1'].entry.thought).toBe('From the feed.')
    })

    it('shows the thought the feed has at once, while the rest of its thread comes', async () => {
      const thread = await signedIn()
      const root = rhizome.state.entries[0]
      useFeedStore().byId[String(root.id)] = { ...root, thought: 'As the feed has it.' }
      const opening = thread.open(String(root.id))
      expect(thread.loading).toBe(true)
      expect(Object.values(thread.nodes).map((n) => n.thought)).toEqual(['As the feed has it.'])
      expect(thread.focusId).toBe(root.id)
      await opening
      expect(thread.loading).toBe(false)
      expect(Object.keys(thread.nodes).length).toBeGreaterThan(1)
    })

    it("takes a thought the feed's cards cite, as the feed read it, instead of asking", async () => {
      rhizome.state.entries[2].references = [1]
      const thread = await signedIn()
      useFeedReferencesStore().references['1'] = { entry: { id: 1, thought: 'Cited in the feed.', type: 'statement' } }
      useFeedReferencesStore().read([], null)
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open('3')
      expect(refs).toEqual([])
      expect(thread.references['1'].entry.thought).toBe('Cited in the feed.')
    })

    it('moves the focus within the thread shown without asking for it again', async () => {
      const thread = await signedIn()
      const threads = requestsTo('/api/fourthought/thread')
      const votes = requestsTo('/api/fourthought/votes')
      await thread.open('1')
      const root = thread.rootId
      const reply = Object.values(thread.nodes).find((node) => node.reply_to != null)
      await thread.open(String(reply.id), null, { within: true })
      expect(threads).toHaveLength(1)
      expect(thread.focusId).toBe(reply.id)
      expect(thread.rootId).toBe(root)
      expect(votes.map((r) => r.params.id)).toEqual(['1', String(reply.id)])
      await thread.open('404', null, { within: true })
      expect(threads).toHaveLength(2)
    })

    it("lets the focus card wait for the thread's vote summary instead of asking too", async () => {
      const thread = await signedIn()
      const votes = requestsTo('/api/fourthought/votes')
      await thread.open('1')
      useVoteSummariesStore().request(thread.nodes['1'])
      await flushPromises()
      expect(votes).toHaveLength(1)
    })

    describe('on a node with the newer API', () => {
      beforeEach(() => { rhizome.state.features = ['thread_votes', 'vote_voters', 'references_batch'] })

      it("takes every card's votes with the thread, and the focus voters from /votes alone", async () => {
        rhizome.state.votes.push({ id: 1, verity: 0.9, valence: 0.4, speaker_id: 'spk-reader' })
        const thread = await signedIn()
        const threads = requestsTo('/api/fourthought/thread')
        const votes = requestsTo('/api/fourthought/votes')
        const lists = requestsTo('/api/fourthought/list')
        await thread.open('1')
        expect(threads[0].params).toMatchObject({ include_votes: '1' })
        expect(votes.map((r) => r.params)).toEqual([{ id: '1', include_voters: '1' }])
        expect(lists).toEqual([])
        expect(thread.voters['1']).toEqual([{ speakerId: 'spk-reader', name: 'Reader', verity: 0.9, valence: 0.4, timestamp: null, iris: false }])
        for (const node of Object.values(thread.nodes)) expect(useVoteSummariesStore().get(node)).not.toBeNull()
      })

      it('reads all references in one request', async () => {
        rhizome.state.entries[2].references = [404, 405]
        const thread = await signedIn()
        const batch = requestsTo('/api/fourthought/references')
        const single = requestsTo('/api/fourthought/reference')
        await thread.open('3')
        expect(batch.map((r) => r.params)).toEqual([{ ids: '404,405' }])
        expect(single).toEqual([])
        expect(thread.references['404']).toEqual({ unavailable: true, reason: 'referenced thought unavailable' })
      })
    })

    it('says a missing thought is not found', async () => {
      const thread = await signedIn()
      await thread.open('404')
      expect(thread.error).toEqual({ kind: 'notFound', message: 'Thought not found' })
      expect(thread.nodes).toEqual({})
      expect(thread.loading).toBe(false)
    })

    it("keeps Rhizome's message for other errors", async () => {
      fail('GET /api/fourthought/thread', 500, 'boom')
      const thread = await signedIn()
      await thread.open('1')
      expect(thread.error).toEqual({ kind: 'server', message: 'boom' })
    })

    it('expires the session on auth', async () => {
      fail('GET /api/fourthought/thread', 401, 'log in')
      const thread = await signedIn()
      await thread.open('1')
      expect(useSessionStore().status).toBe('anonymous')
      expect(thread.error).toBeNull()
    })

    it('applies only the latest call', async () => {
      const thread = await signedIn()
      const gate = held('GET /api/fourthought/thread', () => HttpResponse.json({ root: { id: 1 }, focus_id: 1, nodes: [{ id: 1, reply_to: null }] }))
      const first = thread.open('1')
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      server.resetHandlers()
      await thread.open('3')
      gate.release()
      await first
      expect(thread.focusId).toBe(3)
      expect(Object.keys(thread.nodes)).toEqual(['3'])
    })

    it('drops a failure from a superseded call', async () => {
      const thread = await signedIn()
      const gate = held('GET /api/fourthought/thread', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
      const first = thread.open('1')
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      thread.reset()
      gate.release()
      await first
      expect(thread.error).toBeNull()
      expect(thread.loading).toBe(false)
    })

    it('drops votes and references answered after a reset', async () => {
      rhizome.state.entries[0].references = [3]
      const thread = await signedIn()
      const gates = holdAll({
        'GET /api/fourthought/votes': () => HttpResponse.json({ original: {}, aggregate: null, iris: null }),
        'GET /api/fourthought/reference': () => HttpResponse.json({ error: 'gone' }, { status: 404 })
      })
      const votes = gates['GET /api/fourthought/votes']
      const refs = gates['GET /api/fourthought/reference']
      const opening = thread.open('1')
      await vi.waitFor(() => expect(votes.release && refs.release).toBeTypeOf('function'))
      thread.reset()
      votes.release()
      refs.release()
      await opening
      expect(thread.votes).toEqual({})
      expect(thread.references).toEqual({})
      expect(thread.error).toBeNull()
    })
  })

  describe('loadVotes', () => {
    it('merges the summary and keeps my vote state', async () => {
      const thread = await signedIn()
      await thread.open('1')
      thread.votes['1'].mine = { verity: 1, valence: 1 }
      thread.votes['1'].queued = true
      rhizome.state.votes.push({ id: 1, verity: 0.2, valence: -0.4, speaker_id: 'spk-reader' })
      await thread.loadVotes(1)
      expect(thread.votes['1']).toMatchObject({
        original: { verity: 0.5, valence: 0 },
        aggregate: { verity: 0.2, valence: -0.4, count: 1 },
        iris: null,
        mine: { verity: 1, valence: 1 },
        queued: true
      })
    })

    it('loads a node it has no entry for by its id', async () => {
      const thread = await signedIn()
      const votes = requestsTo('/api/fourthought/votes')
      await thread.loadVotes(3)
      expect(votes[0].params).toEqual({ id: '3' })
      expect(thread.votes['3'].original).toEqual({ verity: 0.5, valence: 0 })
    })

    it('fills in missing aggregate and iris', async () => {
      server.use(...rhizome({ 'GET /api/fourthought/votes': () => HttpResponse.json({ original: { verity: 1, valence: 0 } }) }))
      const thread = await signedIn()
      await thread.loadVotes(1)
      expect(thread.votes['1']).toEqual({ original: { verity: 1, valence: 0 }, aggregate: null, iris: null })
    })

    it('drops a failure answered after a reset', async () => {
      const thread = await signedIn()
      const gate = held('GET /api/fourthought/votes', () => HttpResponse.json({ error: 'late' }, { status: 500 }))
      const loading = thread.loadVotes(1)
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      thread.reset()
      gate.release()
      await loading
      expect(thread.error).toBeNull()
      expect(thread.votes).toEqual({})
    })

    it('keeps a failure in error, and expires on auth', async () => {
      const thread = await signedIn()
      fail('GET /api/fourthought/votes', 500, 'no votes')
      await thread.loadVotes(1)
      expect(thread.error).toEqual({ kind: 'server', message: 'no votes' })
      fail('GET /api/fourthought/votes', 401, 'log in')
      await thread.loadVotes(1)
      expect(useSessionStore().status).toBe('anonymous')
    })
  })

  describe('castVote', () => {
    it('shows my vote at once, then takes the aggregate from the server', async () => {
      const thread = await signedIn()
      await thread.open('1')
      const posts = requestsTo('/api/fourthought/vote')
      const voting = thread.castVote(1, 2, -0.5)
      expect(thread.votes['1']).toMatchObject({ mine: { verity: 1, valence: -0.5 }, pending: true, aggregate: null })
      await voting
      expect(posts[0].body).toEqual({ id: 1, verity: 1, valence: -0.5 })
      expect(thread.votes['1']).toMatchObject({
        mine: { verity: 1, valence: -0.5 },
        pending: false,
        queued: false,
        aggregate: { verity: 1, valence: -0.5, count: 1 }
      })
    })

    it('sends verity 0.5 for a question', async () => {
      const thread = await signedIn()
      await thread.open('3')
      const posts = requestsTo('/api/fourthought/vote')
      await thread.castVote('3', 0.9, 0.3)
      expect(posts[0].body).toEqual({ id: 3, verity: 0.5, valence: 0.3 })
      expect(thread.votes['3'].mine).toEqual({ verity: 0.5, valence: 0.3 })
    })

    it('clamps values that are not numbers to the defaults', async () => {
      const thread = await signedIn()
      await thread.open('1')
      await thread.castVote(1, Number.NaN, undefined)
      expect(thread.votes['1'].mine).toEqual({ verity: 0.5, valence: 0 })
    })

    it('Review Focus 5: sends peer_id on /vote and /votes', async () => {
      addRemoteThread()
      const thread = await signedIn()
      await thread.open(REMOTE, PEER)
      const posts = requestsTo('/api/fourthought/vote')
      const votes = requestsTo('/api/fourthought/votes')
      await thread.castVote(REMOTE, 0.8, 0.1)
      expect(posts[0].body).toEqual({ id: REMOTE, verity: 0.8, valence: 0.1, peer_id: PEER })
      expect(votes[0].params).toEqual({ id: REMOTE, peer_id: PEER })
    })

    it('drops older queued votes for the same thought after a success', async () => {
      const thread = await signedIn()
      await thread.open('1')
      const outbox = useOutboxStore()
      await outbox.enqueue('vote', { id: 1, verity: 0, valence: 0 })
      await outbox.enqueue('vote', { id: 2, verity: 0, valence: 0 })
      const drop = vi.spyOn(outbox, 'dropQueuedVotes')
      await thread.castVote(1, 1, 1)
      expect(drop).toHaveBeenCalledWith(1, null)
      expect(outbox.items.map((item) => item.payload.id)).toEqual([2])
    })

    it('sends one vote at a time per thought', async () => {
      const thread = await signedIn()
      await thread.open('1')
      const posts = requestsTo('/api/fourthought/vote')
      const first = thread.castVote(1, 1, 0)
      await thread.castVote(1, 0, 0)
      await first
      expect(posts).toHaveLength(1)
      expect(thread.votes['1'].mine).toEqual({ verity: 1, valence: 0 })
    })

    it('rolls back on forbidden and keeps the error', async () => {
      const thread = await signedIn()
      await thread.open('1')
      await thread.castVote(1, 0.9, 0)
      fail('POST /api/fourthought/vote', 403, 'staking is not enabled for this account')
      await thread.castVote(1, 0.1, 0.2)
      expect(thread.votes['1']).toMatchObject({ mine: { verity: 0.9, valence: 0 }, pending: false, queued: false })
      expect(thread.error).toEqual({ kind: 'forbidden', message: 'staking is not enabled for this account' })
    })

    it('rolls back to no vote', async () => {
      fail('POST /api/fourthought/vote', 500, 'boom')
      const thread = await signedIn()
      await thread.open('1')
      await thread.castVote(1, 0.9, 0)
      expect(thread.votes['1'].mine).toBeUndefined()
    })

    it('expires and rolls back on auth', async () => {
      fail('POST /api/fourthought/vote', 401, 'log in to vote')
      const thread = await signedIn()
      await thread.open('1')
      await thread.castVote(1, 0.9, 0)
      expect(useSessionStore().status).toBe('anonymous')
      expect(thread.votes['1'].mine).toBeUndefined()
      expect(thread.error).toBeNull()
    })

    it('queues the vote in the outbox on a network error', async () => {
      addRemoteThread()
      const thread = await signedIn()
      await thread.open(REMOTE, PEER)
      offline('POST /api/fourthought/vote')
      await thread.castVote(REMOTE, 0.7, 0.2)
      expect(thread.votes[REMOTE]).toMatchObject({ mine: { verity: 0.7, valence: 0.2 }, pending: false, queued: true })
      const items = await getKV().get(KEYS.outbox)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({ kind: 'vote', payload: { id: REMOTE, verity: 0.7, valence: 0.2, peer_id: PEER }, nodeUrl: NODE })
      expect(thread.error).toBeNull()
    })

    it('rolls back when the outbox cannot take the vote', async () => {
      const thread = await signedIn()
      await thread.open('1')
      offline('POST /api/fourthought/vote')
      vi.spyOn(useOutboxStore(), 'enqueue').mockRejectedValue(new Error('The outbox could not be saved'))
      await thread.castVote(1, 0.7, 0.2)
      expect(thread.votes['1'].mine).toBeUndefined()
      expect(thread.error).toEqual({ kind: 'network', message: 'The outbox could not be saved' })
    })

    it('ignores a failure that arrives after a reset', async () => {
      const thread = await signedIn()
      await thread.open('1')
      let reject
      vi.spyOn(useRhizome(), 'vote').mockReturnValueOnce(new Promise((_resolve, rej) => { reject = rej }))
      const voting = thread.castVote(1, 1, 1)
      thread.reset()
      reject(new RhizomeError('server', { message: 'late' }))
      await voting
      expect(thread.votes).toEqual({})
      expect(thread.error).toBeNull()
    })

    it('ignores a success that arrives after a reset', async () => {
      const thread = await signedIn()
      await thread.open('1')
      let resolve
      vi.spyOn(useRhizome(), 'vote').mockReturnValueOnce(new Promise((res) => { resolve = res }))
      const votes = requestsTo('/api/fourthought/votes')
      const voting = thread.castVote(1, 1, 1)
      thread.reset()
      resolve({})
      await voting
      expect(votes).toHaveLength(0)
      expect(thread.votes).toEqual({})
    })

    describe('after another thread opened', () => {
      async function switched (answer) {
        const thread = await signedIn()
        await thread.open('1')
        let settle
        vi.spyOn(useRhizome(), 'vote').mockReturnValueOnce(new Promise((resolve, reject) => {
          settle = () => answer(resolve, reject)
        }))
        const voting = thread.castVote(1, 1, 1)
        await thread.open('3')
        return { thread, voting, settle: () => settle() }
      }

      it('still drops stale queued votes after a success, but shows nothing', async () => {
        const { thread, voting, settle } = await switched((resolve) => resolve({}))
        const drop = vi.spyOn(useOutboxStore(), 'dropQueuedVotes')
        const votes = requestsTo('/api/fourthought/votes')
        settle()
        await voting
        expect(drop).toHaveBeenCalledWith(1, null)
        expect(votes).toHaveLength(0)
        expect(thread.votes['1']).toBeUndefined()
      })

      it('still queues a vote that failed on the network', async () => {
        const { thread, voting, settle } = await switched((_resolve, reject) => reject(new RhizomeError('network', { message: 'offline' })))
        settle()
        await voting
        expect(useOutboxStore().items.map((item) => item.payload)).toEqual([{ id: 1, verity: 1, valence: 1 }])
        expect(thread.votes['1']).toBeUndefined()
      })

      it('drops any other failure', async () => {
        const { thread, voting, settle } = await switched((_resolve, reject) => reject(new RhizomeError('server', { message: 'boom' })))
        settle()
        await voting
        expect(thread.error).toBeNull()
        expect(thread.votes['1']).toBeUndefined()
      })
    })

    it('votes and reloads with the peer of the voted node, not the open thread', async () => {
      addRemoteThread()
      const thread = await signedIn()
      await thread.open(REMOTE, PEER)
      thread.nodes.other = { id: 'fourthought:stake:other:1', remote: true, peer_id: 'rhizome:other' }
      thread.nodes.local = { id: 'local', remote: false }
      const vote = vi.spyOn(useRhizome(), 'vote').mockResolvedValue({})
      const votes = vi.spyOn(useRhizome(), 'votes').mockResolvedValue({ original: {} })
      await thread.castVote('other', 1, 0)
      await thread.castVote('local', 1, 0)
      expect(vote.mock.calls.map(([body]) => body.peer_id)).toEqual(['rhizome:other', undefined])
      expect(votes.mock.calls.map((call) => call.slice(0, 2))).toEqual([['fourthought:stake:other:1', 'rhizome:other'], ['local', undefined]])
    })

    it('keeps the peer of a vote cast before another thread opened', async () => {
      addRemoteThread()
      const thread = await signedIn()
      await thread.open(REMOTE, PEER)
      let resolve
      vi.spyOn(useRhizome(), 'vote').mockReturnValueOnce(new Promise((res) => { resolve = res }))
      const drop = vi.spyOn(useOutboxStore(), 'dropQueuedVotes')
      const voting = thread.castVote(REMOTE, 1, 0)
      const gate = held('GET /api/fourthought/thread', () => HttpResponse.json({ root: { id: 1 }, focus_id: 1, nodes: [{ id: 1, reply_to: null }] }))
      const opening = thread.open('1')
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      expect(thread.nodes).toEqual({})
      expect(thread.votes).toEqual({})
      resolve({})
      await voting
      expect(drop).toHaveBeenCalledWith(REMOTE, PEER)
      gate.release()
      await opening
    })

    it('expires on auth even after another thread opened', async () => {
      const thread = await signedIn()
      await thread.open('1')
      let reject
      vi.spyOn(useRhizome(), 'vote').mockReturnValueOnce(new Promise((_res, rej) => { reject = rej }))
      const voting = thread.castVote(1, 1, 1)
      await thread.open('3')
      reject(new RhizomeError('auth', { message: 'log in' }))
      await voting
      expect(useSessionStore().status).toBe('anonymous')
      expect(thread.error).toBeNull()
    })

    it('rolls back only my vote state, keeping a summary that arrived meanwhile', async () => {
      const thread = await signedIn()
      await thread.open('1')
      thread.votes['1'].queued = true
      let reject
      vi.spyOn(useRhizome(), 'vote').mockReturnValueOnce(new Promise((_res, rej) => { reject = rej }))
      const voting = thread.castVote(1, 1, 1)
      thread.votes['1'].aggregate = { verity: 0.3, valence: 0, count: 2 }
      reject(new RhizomeError('server', { message: 'boom' }))
      await voting
      expect(thread.votes['1']).toMatchObject({
        original: { verity: 0.5, valence: 0 },
        aggregate: { verity: 0.3, valence: 0, count: 2 },
        iris: null,
        pending: false,
        queued: true
      })
    })

    it('drops a summary that did not exist before a failed vote', async () => {
      fail('POST /api/fourthought/vote', 500, 'boom')
      const thread = await signedIn()
      await thread.castVote(2, 1, 1)
      expect(thread.votes).not.toHaveProperty('2')
    })

    it('votes on a thought whose summary is not loaded yet', async () => {
      const thread = await signedIn()
      await thread.castVote(2, 0.6, 0)
      expect(thread.votes['2']).toMatchObject({ mine: { verity: 0.6, valence: 0 }, pending: false, aggregate: { count: 1 } })
    })
  })

  describe('insert', () => {
    it('adds a node, marks it remote in a peer thread, and loads its references', async () => {
      addRemoteThread()
      const thread = await signedIn()
      await thread.open(REMOTE, PEER)
      const refs = requestsTo('/api/fourthought/reference')
      thread.insert({ id: 50, reply_to: REMOTE, timestamp: '2026-12-02T00:00:00Z', references: [2] })
      await vi.waitFor(() => expect(thread.references['2']).toBeDefined())
      expect(refs).toHaveLength(1)
      expect(thread.nodes['50']).toMatchObject({ remote: true, peer_id: PEER })
      expect(ids(thread.tree)).toEqual([[REMOTE, ['fourthought:stake:peer.test:8', 50]]])
    })

    it('adds a local node as it is', async () => {
      const thread = await signedIn()
      await thread.open('1')
      thread.insert({ id: 50, reply_to: 1, timestamp: '2026-12-09T00:00:00Z' })
      expect(thread.nodes['50']).toEqual({ id: 50, reply_to: 1, timestamp: '2026-12-09T00:00:00Z' })
    })
  })

  it('asks again for a reference that failed on the network', async () => {
    rhizome.state.entries[0].references = [3]
    const thread = await signedIn()
    const refs = requestsTo('/api/fourthought/reference')
    offline('GET /api/fourthought/reference')
    await thread.open('1')
    expect(thread.references).not.toHaveProperty('3')
    server.resetHandlers()
    await thread.insert({ id: 50, reply_to: 1, timestamp: 'z', references: [3] })
    expect(refs).toHaveLength(2)
    expect(thread.references['3'].entry).toMatchObject({ id: 3 })
  })

  it('focuses the thought a vote is on when the vote is asked for', async () => {
    const reply = rhizome.state.entries.find((e) => String(e.id) === '2')
    rhizome.state.entries.push({ ...reply, id: 9, thought: 'A vote.', reply_to: 2, assessment_of: 2, speaker_id: 'spk-bob', timestamp: '2026-12-02T10:00:00Z' })
    const thread = await signedIn()
    await thread.open('9')
    expect(Object.keys(thread.nodes)).toEqual(['1', '2'])
    expect(thread.focusId).toBe(2)
    expect(thread.askedId).toBe('9')
    // Opening it again keeps what is shown.
    const opening = thread.open('9')
    expect(Object.keys(thread.nodes)).toEqual(['1', '2'])
    await opening
    expect(thread.focusId).toBe(2)
  })

  it('keeps the thread shown when it is opened again', async () => {
    const thread = await signedIn()
    await thread.open('1')
    const opening = thread.open('1')
    expect(Object.keys(thread.nodes)).toEqual(['1', '2'])
    await opening
  })

  it('clears the thread shown when another peer opens', async () => {
    const thread = await signedIn()
    await thread.open('1')
    const opening = thread.open('1', PEER)
    expect(thread.nodes).toEqual({})
    await opening
  })

  it('expires the session when a reference needs a login', async () => {
    rhizome.state.entries[0].references = [3]
    fail('GET /api/fourthought/reference', 401, 'log in to use another node')
    const thread = await signedIn()
    await thread.open('1')
    expect(useSessionStore().status).toBe('anonymous')
    expect(thread.references['3']).toMatchObject({ unavailable: true })
  })

  it('reset clears everything', async () => {
    addRemoteThread()
    rhizome.state.entries[3].references = [3]
    const thread = await signedIn()
    await thread.open(REMOTE, PEER)
    expect(thread.references['3']).toBeDefined()
    thread.error = { kind: 'server', message: 'x' }
    thread.reset()
    expect(thread).toMatchObject({ rootId: null, focusId: null, peerId: null, loading: false, nodes: {}, tree: [], votes: {}, references: {}, error: null })
  })
})

describe('latestVoters', () => {
  const parent = { id: 1, thought: 'The river is rising.', type: 'statement' }
  const row = (id, fields) => ({ id, reply_to: 1, thought: parent.thought, type: parent.type, verity: 0.5, valence: 0, timestamp: `2026-12-0${id}T00:00:00`, ...fields })

  it("keeps each speaker's latest vote, newest first, and skips replies", () => {
    const voters = latestVoters(parent, [
      row(1, { speaker_id: 'a', username: 'A', verity: 0.1 }),
      row(2, { speaker_id: 'b', username: 'B' }),
      row(3, { speaker_id: 'a', username: 'A', verity: 0.9 }),
      row(4, { speaker_id: 'c', thought: 'A reply.' }),
      row(5, { speaker_id: 'd', type: 'question' }),
      row(6, { speaker_id: '' })
    ])
    expect(voters.map((v) => [v.speakerId, v.verity])).toEqual([['a', 0.9], ['b', 0.5]])
    expect(voters[0]).toMatchObject({ name: 'A', timestamp: '2026-12-03T00:00:00', iris: false })
  })

  it('counts an assessment whatever its text, and flags Iris', () => {
    const voters = latestVoters(parent, [row(1, { speaker_id: 'i', thought: 'x', assessment_of: 1, source_kind: 'iris' })])
    expect(voters).toEqual([expect.objectContaining({ speakerId: 'i', name: 'i', iris: true })])
  })
})

describe('the thread store, further', () => {
  describe('remembered thoughts', () => {
    it('keeps a feed card\'s thought for its votes, and ignores one without an id', async () => {
      const thread = await signedIn()
      thread.remember(null)
      thread.remember({ thought: 'No id.' })
      thread.remember({ id: 'fourthought:stake:peer.test:7', remote: true, peer_id: PEER, type: 'question' })
      expect(Object.keys(thread.known)).toEqual(['fourthought:stake:peer.test:7'])
      const votes = requestsTo('/api/fourthought/vote')
      server.use(...rhizome({ 'POST /api/fourthought/vote': () => HttpResponse.json({ ok: true }), 'GET /api/fourthought/votes': () => HttpResponse.json({ original: {}, aggregate: null, iris: null }) }))
      await thread.castVote('fourthought:stake:peer.test:7', 0.9, 0.2)
      expect(votes[0].body).toEqual({ id: 'fourthought:stake:peer.test:7', verity: 0.5, valence: 0.2, peer_id: PEER })
    })
  })

  describe('voters', () => {
    it('names a voter by speaker id where the node gives no name', async () => {
      rhizome.state.features = ['vote_voters']
      server.use(...rhizome({
        'GET /api/fourthought/votes': () => HttpResponse.json({ original: {}, voters: [{ speaker_id: 42, verity: '0.7', valence: 0 }] })
      }))
      const thread = await signedIn()
      await thread.open('1')
      expect(thread.voters['1']).toEqual([{ speakerId: '42', name: '42', verity: 0.7, valence: 0, timestamp: null, iris: false }])
    })

    it('lists no voters when the replies come without entries', async () => {
      server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.json({}) }))
      const thread = await signedIn()
      await thread.open('1')
      expect(thread.voters['1']).toEqual([])
    })

    it('keeps no voters, and leaves the session, when their read fails', async () => {
      fail('GET /api/fourthought/list', 500, 'boom')
      const thread = await signedIn()
      await thread.open('1')
      expect(thread.voters).toEqual({})
      expect(thread.error).toBeNull()
      expect(useSessionStore().status).toBe('authenticated')
    })

    it('expires the session when reading the voters needs a login', async () => {
      fail('GET /api/fourthought/list', 401, 'log in')
      const thread = await signedIn()
      await thread.open('1')
      expect(useSessionStore().status).toBe('anonymous')
    })

    it('drops voters, and a login failure, answered after a reset', async () => {
      const thread = await signedIn()
      await thread.open('1')
      const gate = held('GET /api/fourthought/list', () => HttpResponse.json({ entries: [] }))
      const loading = thread.loadVotes(1)
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      thread.reset()
      gate.release()
      await loading
      expect(thread.voters).toEqual({})
      server.resetHandlers()
      await thread.open('1')
      const login = held('GET /api/fourthought/list', () => HttpResponse.json({ error: 'log in' }, { status: 401 }))
      const again = thread.loadVotes(1)
      await vi.waitFor(() => expect(login.release).toBeTypeOf('function'))
      thread.reset()
      login.release()
      await again
      expect(useSessionStore().status).toBe('authenticated')
    })
  })

  describe('vote summaries', () => {
    it("lets the thought's card ask again after the thread's read of its summary failed", async () => {
      const thread = await signedIn()
      await thread.open('1')
      const votes = requestsTo('/api/fourthought/votes')
      server.use(...rhizome({ 'GET /api/fourthought/votes': () => HttpResponse.json({ error: 'boom' }, { status: 500 }) }))
      useVoteSummariesStore().reset()
      await thread.loadVotes(1)
      expect(thread.error).toEqual({ kind: 'server', message: 'boom' })
      server.resetHandlers()
      useVoteSummariesStore().request(thread.nodes['1'])
      await vi.waitFor(() => expect(useVoteSummariesStore().get(thread.nodes['1'])).not.toBeNull())
      expect(votes).toHaveLength(2)
    })

    it('asks for no summary when moving the focus to a thought whose votes it has', async () => {
      const thread = await signedIn()
      await thread.open('1')
      await thread.open('2', null, { within: true })
      const votes = requestsTo('/api/fourthought/votes')
      await thread.open('1', null, { within: true })
      expect(thread.focusId).toBe(1)
      expect(votes).toEqual([])
    })
  })

  describe('references', () => {
    it('takes a referenced thought listed under its stake id instead of asking', async () => {
      rhizome.state.entries[2].references = ['fourthought:stake:home:1']
      const thread = await signedIn()
      useFeedStore().upsert({ id: 1, stake_id: 'fourthought:stake:home:1', thought: 'From the feed.' })
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open('3')
      expect(refs).toEqual([])
      expect(thread.references['fourthought:stake:home:1'].entry.thought).toBe('From the feed.')
    })

    it("takes a thought a peer's feed cites, marked as that peer's", async () => {
      addRemoteThread()
      rhizome.state.entries[3].references = ['fourthought:stake:peer.test:3']
      const thread = await signedIn()
      const feedRefs = useFeedReferencesStore()
      feedRefs.read([], PEER)
      feedRefs.references['fourthought:stake:peer.test:3'] = { entry: { id: 'fourthought:stake:peer.test:3', thought: 'Cited on the peer.' } }
      const refs = requestsTo('/api/fourthought/reference')
      await thread.open(REMOTE, PEER)
      expect(refs).toEqual([])
      expect(thread.references['fourthought:stake:peer.test:3'].entry).toEqual({ id: 'fourthought:stake:peer.test:3', thought: 'Cited on the peer.', remote: true, peer_id: PEER })
    })

    it('reports a thought that failed to load without a message as unavailable without a reason', async () => {
      rhizome.state.entries[0].references = [3]
      const thread = await signedIn()
      vi.spyOn(useRhizome(), 'reference').mockRejectedValue(Object.assign(new Error(''), { kind: 'server' }))
      await thread.open('1')
      expect(thread.references['3']).toEqual({ unavailable: true, reason: '' })
    })

    it('expires the session when a reference of an inserted reply needs a login', async () => {
      const thread = await signedIn()
      await thread.open('1')
      fail('GET /api/fourthought/reference', 401, 'log in')
      await thread.insert({ id: 50, reply_to: 1, timestamp: 'z', references: [3] })
      expect(useSessionStore().status).toBe('anonymous')
    })

    describe('in one request', () => {
      beforeEach(() => { rhizome.state.features = ['references_batch'] })

      it('takes the thoughts found, and reports one missing without a reason', async () => {
        rhizome.state.entries[0].references = [3, 404]
        server.use(...rhizome({ 'GET /api/fourthought/references': () => HttpResponse.json({ entries: { 3: { id: 3, thought: 'Found.' } } }) }))
        const thread = await signedIn()
        await thread.open('1')
        expect(thread.references['3']).toEqual({ entry: { id: 3, thought: 'Found.' } })
        expect(thread.references['404']).toEqual({ unavailable: true, reason: '' })
      })

      it('shows what the node keeps putting off as unavailable, and asks again next time', async () => {
        rhizome.state.entries[0].references = [3]
        const thread = await signedIn()
        const references = vi.spyOn(useRhizome(), 'references').mockResolvedValue({ entries: {}, unavailable: { 3: 'retry later' } })
        const opening = thread.open('1')
        await vi.waitFor(() => expect(thread.references['3']).toEqual({ unavailable: true, reason: '' }), { timeout: 8000 })
        await opening
        references.mockResolvedValue({ entries: { 3: { id: 3, thought: 'Here now.' } } })
        await thread.insert({ id: 50, reply_to: 1, timestamp: 'z', references: [3] })
        expect(thread.references['3'].entry.thought).toBe('Here now.')
      }, 10000)

      it('asks again for a batch that failed', async () => {
        rhizome.state.entries[0].references = [3]
        server.use(...rhizome({ 'GET /api/fourthought/references': () => HttpResponse.json({ error: 'boom' }, { status: 500 }) }))
        const thread = await signedIn()
        const batches = requestsTo('/api/fourthought/references')
        await thread.open('1')
        expect(thread.references).toEqual({})
        expect(useSessionStore().status).toBe('authenticated')
        server.resetHandlers()
        await thread.insert({ id: 50, reply_to: 1, timestamp: 'z', references: [3] })
        expect(batches).toHaveLength(2)
        expect(thread.references['3'].entry).toMatchObject({ id: 3 })
      })

      it('expires the session when the batch needs a login', async () => {
        rhizome.state.entries[0].references = [3]
        fail('GET /api/fourthought/references', 401, 'log in')
        const thread = await signedIn()
        await thread.open('1')
        expect(useSessionStore().status).toBe('anonymous')
      })

      it('drops a batch, and a login failure, answered after the thread changed node', async () => {
        rhizome.state.entries[0].references = [3]
        addRemoteThread()
        const thread = await signedIn()
        const gate = held('GET /api/fourthought/references', () => HttpResponse.json({ entries: { 3: { id: 3 } } }))
        const opening = thread.open('1')
        await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
        await thread.open(REMOTE, PEER)
        gate.release()
        await opening
        expect(thread.references).toEqual({})
        thread.reset()
        const login = held('GET /api/fourthought/references', () => HttpResponse.json({ error: 'log in' }, { status: 401 }))
        const again = thread.open('1')
        await vi.waitFor(() => expect(login.release).toBeTypeOf('function'))
        thread.reset()
        login.release()
        await again
        expect(useSessionStore().status).toBe('authenticated')
      })
    })
  })

  describe('a vote asked for', () => {
    it('focuses the thought a reply repeating it votes on', async () => {
      const parent = rhizome.state.entries[1]
      rhizome.state.entries.push({ ...parent, id: 10, reply_to: 2, speaker_id: 'spk-reader', timestamp: '2026-12-03T10:00:00Z' })
      const thread = await signedIn()
      await thread.open('10')
      expect(thread.focusId).toBe(2)
    })

    it('focuses the vote itself when what it is on is not shown, or cannot be read', async () => {
      const parent = rhizome.state.entries[1]
      rhizome.state.entries.push({ ...parent, id: 10, reply_to: 2, speaker_id: 'spk-reader', timestamp: '2026-12-03T10:00:00Z' })
      server.use(...rhizome({ 'GET /api/fourthought/reference': () => HttpResponse.json({ entry: { id: 10, reply_to: 77 } }) }))
      const thread = await signedIn()
      await thread.open('10')
      expect(thread.focusId).toBe(10)
      server.use(...rhizome({ 'GET /api/fourthought/reference': () => HttpResponse.json({ entry: null }) }))
      await thread.open('10')
      expect(thread.focusId).toBe(10)
      fail('GET /api/fourthought/reference', 500, 'boom')
      await thread.open('10')
      expect(thread.focusId).toBe(10)
      expect(thread.error).toBeNull()
    })

    it('drops a vote answered after another thread opened', async () => {
      const parent = rhizome.state.entries[1]
      rhizome.state.entries.push({ ...parent, id: 10, reply_to: 2, speaker_id: 'spk-reader', timestamp: '2026-12-03T10:00:00Z' })
      const thread = await signedIn()
      const gate = held('GET /api/fourthought/reference', () => HttpResponse.json({ entry: { id: 10, reply_to: 2 } }))
      const opening = thread.open('10')
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      server.resetHandlers()
      const other = thread.open('3')
      gate.release()
      await Promise.all([opening, other])
      expect(thread.focusId).toBe(3)
      expect(thread.rootId).toBe(3)
    })
  })

  describe('refresh', () => {
    it('asks nothing before a thread is shown, while it loads, after it failed, or without the thought asked for', async () => {
      const thread = await signedIn()
      const threads = requestsTo('/api/fourthought/thread')
      await thread.refresh()
      const opening = thread.open('1')
      await thread.refresh()
      await opening
      expect(threads).toHaveLength(1)
      thread.error = { kind: 'server', message: 'x' }
      await thread.refresh()
      thread.error = null
      thread.askedId = null
      await thread.refresh()
      expect(threads).toHaveLength(1)
    })

    it('joins replies that arrived since to the cards shown, reading only their references', async () => {
      rhizome.state.features = ['thread_votes']
      rhizome.state.entries[0].references = [3]
      const thread = await signedIn()
      await thread.open('1')
      const shown = thread.nodes['2']
      const refs = requestsTo('/api/fourthought/reference')
      rhizome.state.entries.push({ ...rhizome.state.entries[1], id: 11, thought: 'It is still rising.', reply_to: 1, references: [404], timestamp: '2026-12-04T10:00:00Z' })
      await thread.refresh()
      expect(Object.keys(thread.nodes)).toEqual(['1', '2', '11'])
      expect(thread.nodes['2']).toEqual(shown)
      expect(thread.loading).toBe(false)
      expect(refs.map((r) => r.params.id)).toEqual(['404'])
      expect(useVoteSummariesStore().get(thread.nodes['11'])).toMatchObject({ original: { verity: 0.5, valence: 0 } })
    })

    it("reads a peer's thread again from the peer, marking its cards remote", async () => {
      addRemoteThread()
      const thread = await signedIn()
      await thread.open(REMOTE, PEER)
      const threads = requestsTo('/api/fourthought/thread')
      await thread.refresh()
      expect(threads[0].params).toMatchObject({ id: REMOTE, peer_id: PEER })
      expect(Object.values(thread.nodes).every((n) => n.remote && n.peer_id === PEER)).toBe(true)
    })

    it('keeps the thread shown when reading it again fails', async () => {
      const thread = await signedIn()
      await thread.open('1')
      const shown = { ...thread.nodes }
      fail('GET /api/fourthought/thread', 500, 'boom')
      await thread.refresh()
      expect(thread.nodes).toEqual(shown)
      expect(thread.error).toBeNull()
    })

    it('drops an answer once another thread opened', async () => {
      const thread = await signedIn()
      await thread.open('1')
      const gate = held('GET /api/fourthought/thread', () => HttpResponse.json({ root: { id: 100 }, focus_id: 100, nodes: [{ id: 100, reply_to: null, timestamp: 'a' }] }))
      const refreshing = thread.refresh()
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      server.resetHandlers()
      await thread.open('3')
      gate.release()
      await refreshing
      expect(Object.keys(thread.nodes)).toEqual(['3'])
    })
  })
})

describe('latestVoters, further', () => {
  it('gives a vote without a time a null timestamp', () => {
    const parent = { id: 1, thought: 'P.', type: 'statement' }
    expect(latestVoters(parent, [{ id: 5, assessment_of: 1, speaker_id: 's', verity: 1, valence: 0 }])).toEqual([
      { speakerId: 's', name: 's', verity: 1, valence: 0, timestamp: null, iris: false }
    ])
  })
})

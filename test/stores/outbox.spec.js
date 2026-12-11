import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { findExistingStake, isQueueable, useOutboxStore } from 'src/stores/outbox.js'
import { createPinia, setActivePinia } from 'pinia'

beforeEach(() => atNodeOrigin())
afterEach(async () => {
  delete navigator.locks
  delete navigator.serviceWorker
  delete window.SyncManager
  await resetApp()
})

const STAKE = {
  thought: 'Queued thought.',
  type: 'statement',
  domain: 'cognicism',
  verity: 0.5,
  valence: 0,
  tier: 'local',
  reply_to: null,
  references: []
}

let seq = 0
const item = (fields = {}) => ({
  clientId: `c-${++seq}`,
  kind: 'stake',
  payload: { ...STAKE },
  queuedAt: '2026-12-05T10:00:00.000Z',
  attempts: 0,
  lastError: null,
  state: 'queued',
  speakerId: 'spk-alice',
  nodeUrl: NODE,
  ...fields
})

async function signedIn (login = 'alice') {
  rhizome.signIn(login)
  await useSessionStore().init()
  return useOutboxStore()
}

async function seeded (items, login = 'alice') {
  await getKV().set(KEYS.outbox, items)
  return signedIn(login)
}

/** Every request whose path is `path`, as `{ method, url, body }`. */
function requestsTo (path) {
  const seen = []
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname !== path) return
    const body = request.method === 'GET' ? null : await request.clone().json()
    seen.push({ method: request.method, url, body })
  })
  return seen
}

const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

const offline = (route) => server.use(...rhizome({ [route]: () => HttpResponse.error() }))

const stored = () => getKV().get(KEYS.outbox)

/**
 * Holds the first stake POST until `release()`, which hands it to the fake
 * node as it stands then; later stake POSTs pass straight through.
 */
function holdStake () {
  let release = null
  server.use(http.post(NODE + '/api/fourthought/stake', () => {
    if (release) return undefined
    return new Promise((resolve) => {
      release = () => resolve(undefined)
    })
  }))
  return {
    pending: () => release !== null,
    release: () => release()
  }
}

/** A `navigator.locks` that grants each name to one holder at a time, and records requests. */
function stubLocks () {
  const tails = new Map()
  const names = []
  const locks = {
    request (name, fn) {
      names.push(name)
      const run = (tails.get(name) ?? Promise.resolve()).then(() => fn())
      tails.set(name, run.catch(() => {}))
      return run
    }
  }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
  return names
}

describe('isQueueable', () => {
  it('is true only for network errors', () => {
    expect(isQueueable(new RhizomeError('network'))).toBe(true)
    for (const kind of ['auth', 'csrf', 'validation', 'server']) {
      expect(isQueueable(new RhizomeError(kind))).toBe(false)
    }
    expect(isQueueable(null)).toBe(false)
  })
})

describe('findExistingStake', () => {
  it('lists my stakes after queuedAt minus five minutes and matches the exact text', async () => {
    rhizome.signIn('alice')
    rhizome.state.entries.push(
      { ...rhizome.state.entries[0], id: 10, thought: 'Queued thought. Longer', timestamp: '2026-12-05T10:01:00.000Z' },
      { ...rhizome.state.entries[0], id: 11, thought: 'Queued thought.', timestamp: '2026-12-05T09:57:00.000Z' }
    )
    const lists = requestsTo('/api/fourthought/list')
    const entry = await findExistingStake(useRhizome(), STAKE, '2026-12-05T10:00:00.000Z', 'spk-alice')
    expect(entry.id).toBe(11)
    const params = Object.fromEntries(lists[0].url.searchParams)
    expect(params).toMatchObject({
      q: 'Queued thought.', speaker_id: 'spk-alice', after: '2026-12-05T09:55:00.000Z', limit: '20'
    })
  })

  it('returns null without an exact match, or for another speaker or an older stake', async () => {
    rhizome.state.entries.push(
      { ...rhizome.state.entries[0], id: 10, thought: 'Queued thought. Longer', timestamp: '2026-12-05T10:01:00.000Z' },
      { ...rhizome.state.entries[0], id: 11, thought: 'Queued thought.', speaker_id: 'spk-reader', timestamp: '2026-12-05T10:01:00.000Z' },
      { ...rhizome.state.entries[0], id: 12, thought: 'Queued thought.', timestamp: '2026-12-05T09:50:00.000Z' }
    )
    expect(await findExistingStake(useRhizome(), STAKE, '2026-12-05T10:00:00.000Z', 'spk-alice')).toBeNull()
  })
})

describe('useOutboxStore', () => {
  describe('enqueue', () => {
    it('queues a plain item bound to the speaker and node, and persists it', async () => {
      const outbox = await signedIn()
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T12:00:00.000Z') })
      const payload = { ...STAKE }
      const queued = await outbox.enqueue('stake', payload)
      expect(queued).toEqual({
        clientId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        kind: 'stake',
        payload: STAKE,
        queuedAt: '2026-12-05T12:00:00.000Z',
        attempts: 0,
        lastError: null,
        state: 'queued',
        speakerId: 'spk-alice',
        nodeUrl: NODE
      })
      expect(queued.payload).not.toBe(payload)
      expect(outbox.items).toEqual([queued])
      expect(outbox.count).toBe(1)
      expect(await stored()).toEqual([queued])
    })

    it('never stores an IRIS receipt with a stake', async () => {
      const outbox = await signedIn()
      const queued = await outbox.enqueue('stake', { ...STAKE, iris_assessment_receipt: 'r' })
      expect(queued.payload).not.toHaveProperty('iris_assessment_receipt')
      expect((await stored())[0].payload).not.toHaveProperty('iris_assessment_receipt')
      expect(outbox.items[0].payload).toEqual(STAKE)
    })

    it('queues a stake that may have landed with attempts', async () => {
      const outbox = await signedIn()
      expect((await outbox.enqueue('stake', STAKE, { attempts: 1 })).attempts).toBe(1)
      expect((await stored())[0].attempts).toBe(1)
    })

    it('keeps the item in memory when storage cannot be written', async () => {
      const outbox = await signedIn()
      await outbox.load()
      vi.spyOn(getKV(), 'set').mockRejectedValue(new Error('full'))
      await outbox.enqueue('stake', STAKE)
      expect(outbox.items).toHaveLength(1)
    })

    it('gives each item its own clientId', async () => {
      const outbox = await signedIn()
      const a = await outbox.enqueue('vote', { id: 1, verity: 1, valence: 0 })
      const b = await outbox.enqueue('vote', { id: 1, verity: 0, valence: 0 })
      expect(a.clientId).not.toBe(b.clientId)
    })

    it('keeps the stored items it had not loaded yet', async () => {
      const old = item()
      const outbox = await seeded([old])
      await outbox.enqueue('stake', { ...STAKE, thought: 'New.' })
      expect((await stored()).map((i) => i.payload.thought)).toEqual(['Queued thought.', 'New.'])
    })

    it('throws without an authenticated speaker', async () => {
      const outbox = useOutboxStore()
      await useSessionStore().init()
      await expect(outbox.enqueue('stake', STAKE)).rejects.toThrow(/authenticated/)
      expect(outbox.items).toEqual([])
    })

    it('throws for an unknown kind', async () => {
      const outbox = await signedIn()
      await expect(outbox.enqueue('reply', STAKE)).rejects.toThrow(/kind/)
    })

    it('registers Background Sync', async () => {
      const register = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { ready: Promise.resolve({ sync: { register } }) }
      })
      window.SyncManager = function SyncManager () {}
      const outbox = await signedIn()
      await outbox.enqueue('stake', STAKE)
      await vi.waitFor(() => expect(register).toHaveBeenCalledWith('jot-outbox'))
    })
  })

  describe('load', () => {
    it('restores queued items from storage', async () => {
      const items = [item(), item({ state: 'failed', lastError: { kind: 'validation', message: 'no' } })]
      await getKV().set(KEYS.outbox, items)
      const outbox = useOutboxStore()
      await outbox.load()
      expect(outbox.items).toEqual(items)
      expect(outbox.count).toBe(1)
      expect(outbox.failedCount).toBe(1)
    })

    it('drops malformed items and keeps valid ones', async () => {
      const valid = item()
      const vote = item({ kind: 'vote', payload: { id: 'fourthought:stake:x', verity: 1, valence: 0 }, sentAt: '2026-12-05T10:00:01.000Z' })
      await getKV().set(KEYS.outbox, [
        null,
        'item',
        item({ clientId: '' }),
        item({ clientId: 7 }),
        item({ kind: 'reply' }),
        item({ payload: null }),
        item({ payload: 'text' }),
        item({ payload: { thought: 3 } }),
        item({ kind: 'vote', payload: { id: 'nope' } }),
        item({ queuedAt: 'yesterday' }),
        item({ queuedAt: 5 }),
        item({ attempts: -1 }),
        item({ attempts: 1.5 }),
        item({ sentAt: 'soon' }),
        item({ state: 'sent' }),
        item({ lastError: 'boom' }),
        item({ lastError: { message: 3 } }),
        item({ speakerId: null }),
        item({ nodeUrl: null }),
        valid,
        vote
      ])
      const outbox = useOutboxStore()
      await outbox.load()
      expect(outbox.items).toEqual([valid, vote])
    })

    it('ignores a stored value that is not a list', async () => {
      await getKV().set(KEYS.outbox, { items: [item()] })
      const outbox = useOutboxStore()
      await outbox.load()
      expect(outbox.items).toEqual([])
    })

    it('reads storage once for concurrent and later calls', async () => {
      const get = vi.spyOn(getKV(), 'get')
      const outbox = useOutboxStore()
      await Promise.all([outbox.load(), outbox.load()])
      await outbox.load()
      expect(get).toHaveBeenCalledTimes(1)
    })

    it('never rejects, and reads again after a storage failure', async () => {
      const get = vi.spyOn(getKV(), 'get').mockRejectedValueOnce(new Error('gone'))
      await getKV().set(KEYS.outbox, [item()])
      const outbox = useOutboxStore()
      await expect(outbox.load()).resolves.toBeUndefined()
      expect(outbox.items).toEqual([])
      await outbox.load()
      expect(outbox.items).toHaveLength(1)
      expect(get).toHaveBeenCalledTimes(2)
    })
  })

  describe('flush', () => {
    it('stores sentAt before posting', async () => {
      const outbox = await seeded([item()])
      let atPost
      server.events.on('request:start', async ({ request }) => {
        if (new URL(request.url).pathname === '/api/fourthought/stake') atPost = await stored()
      })
      await outbox.flush()
      expect(atPost[0].sentAt).toEqual(expect.any(String))
    })

    it('stakes and removes a queued item, persisting the empty queue', async () => {
      const outbox = await seeded([item()])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes.map((r) => r.body)).toEqual([STAKE])
      expect(outbox.items).toEqual([])
      expect(await stored()).toEqual([])
      expect(rhizome.state.entries.at(-1).thought).toBe('Queued thought.')
    })

    it('sends a vote', async () => {
      const outbox = await seeded([item({ kind: 'vote', payload: { id: 1, verity: 0.9, valence: -0.2 } })])
      await outbox.flush()
      expect(rhizome.state.votes).toEqual([{ id: 1, verity: 0.9, valence: -0.2, speaker_id: 'spk-alice' }])
      expect(outbox.items).toEqual([])
    })

    it('Review Focus 3: two flushes in one tick post each stake once', async () => {
      const outbox = await seeded([item()])
      const stakes = requestsTo('/api/fourthought/stake')
      let settled = 0
      const a = outbox.flush().then(() => settled++)
      const b = outbox.flush().then(() => {
        expect(settled).toBe(1)
        settled++
      })
      await Promise.all([a, b])
      expect(settled).toBe(2)
      expect(stakes).toHaveLength(1)
      await outbox.flush()
      expect(stakes).toHaveLength(1)
    })

    it('runs again once the previous flush settled', async () => {
      const outbox = await seeded([item()])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      await outbox.enqueue('stake', { ...STAKE, thought: 'Second.' })
      await outbox.flush()
      expect(stakes.map((r) => r.body.thought)).toEqual(['Queued thought.', 'Second.'])
    })

    it('sends oldest first', async () => {
      const outbox = await seeded([
        item({ payload: { ...STAKE, thought: 'Late.' }, queuedAt: '2026-12-05T11:00:00.000Z' }),
        item({ payload: { ...STAKE, thought: 'Early.' }, queuedAt: '2026-12-05T09:00:00.000Z' })
      ])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes.map((r) => r.body.thought)).toEqual(['Early.', 'Late.'])
    })

    it('does nothing unless authenticated', async () => {
      await getKV().set(KEYS.outbox, [item()])
      await useSessionStore().init()
      const outbox = useOutboxStore()
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes).toHaveLength(0)
      expect(outbox.items).toHaveLength(1)
    })

    it("never posts alice's stake while reader is logged in", async () => {
      const outbox = await seeded([item()], 'reader')
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes).toHaveLength(0)
      expect(outbox.items).toHaveLength(1)
      expect(outbox.items[0].state).toBe('queued')
    })

    it('leaves items queued for another node', async () => {
      const outbox = await seeded([item({ nodeUrl: 'https://other.test' })])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes).toHaveLength(0)
      expect(outbox.items).toHaveLength(1)
    })

    it('skips failed items', async () => {
      const outbox = await seeded([item({ state: 'failed', lastError: { kind: 'validation', message: 'no' } })])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes).toHaveLength(0)
    })

    it('does not send an item discarded while the flush runs', async () => {
      const first = item({ payload: { ...STAKE, thought: 'First.' }, queuedAt: '2026-12-05T09:00:00.000Z' })
      const second = item({ payload: { ...STAKE, thought: 'Second.' } })
      const outbox = await seeded([first, second])
      const stakes = requestsTo('/api/fourthought/stake')
      const stake = useRhizome().stake
      vi.spyOn(useRhizome(), 'stake').mockImplementation(async (payload) => {
        await outbox.discard(second.clientId)
        return stake(payload)
      })
      await outbox.flush()
      expect(stakes.map((r) => r.body.thought)).toEqual(['First.'])
      expect(outbox.items).toEqual([])
    })

    it('does not post an item discarded during its duplicate check', async () => {
      const queued = item({ attempts: 1 })
      const outbox = await seeded([queued])
      const stakes = requestsTo('/api/fourthought/stake')
      vi.spyOn(useRhizome(), 'list').mockImplementation(async () => {
        await outbox.discard(queued.clientId)
        return { entries: [] }
      })
      await outbox.flush()
      expect(stakes).toHaveLength(0)
      expect(outbox.items).toEqual([])
    })

    it('stops without touching the item when the session ends during the duplicate check', async () => {
      const queued = item({ attempts: 1 })
      const outbox = await seeded([queued])
      const stakes = requestsTo('/api/fourthought/stake')
      vi.spyOn(useRhizome(), 'list').mockImplementation(async () => {
        useSessionStore().expire()
        return { entries: [] }
      })
      await outbox.flush()
      expect(stakes).toHaveLength(0)
      expect(await stored()).toEqual([queued])
    })

    it('treats csrf after the session ended like auth: queued, and the flush stops', async () => {
      const outbox = await seeded([item({ queuedAt: '2026-12-05T09:00:00.000Z' }), item()])
      const stakes = requestsTo('/api/fourthought/stake')
      vi.spyOn(useRhizome(), 'stake').mockImplementation(async () => {
        useSessionStore().expire()
        throw new RhizomeError('csrf', { message: 'invalid CSRF token' })
      })
      await outbox.flush()
      expect(useRhizome().stake).toHaveBeenCalledTimes(1)
      expect(stakes).toHaveLength(0)
      expect(outbox.items.map((i) => i.state)).toEqual(['queued', 'queued'])
      expect(outbox.items[0]).toMatchObject({ attempts: 0, lastError: { kind: 'csrf' } })
    })

    it.each(['stake', 'vote'])('never sends a %s once another account is applied while sentAt is stored', async (kind) => {
      const queued = kind === 'stake'
        ? item()
        : item({ kind: 'vote', payload: { id: 1, verity: 0.8, valence: 0.2 } })
      const outbox = await seeded([queued])
      const session = useSessionStore()
      const stakes = requestsTo('/api/fourthought/stake')
      const votes = requestsTo('/api/fourthought/vote')
      const posts = () => stakes.length + votes.length
      const kv = getKV()
      const set = kv.set.bind(kv)
      vi.spyOn(kv, 'set').mockImplementation(async (key, value) => {
        if (key === KEYS.outbox && value.some((i) => i.sentAt)) {
          rhizome.signIn('reader')
          await session.revalidate()
        }
        return set(key, value)
      })
      expect(await outbox.flush()).toBeUndefined()
      expect(session.displayName).toBe('Reader')
      expect(posts()).toBe(0)
      const [left] = await stored()
      expect(left).toMatchObject({ clientId: queued.clientId, state: 'queued', attempts: 0, lastError: null })
    })

    it('never resends a stake as the account applied while its POST was out', async () => {
      const queued = item()
      const outbox = await seeded([queued])
      const session = useSessionStore()
      rhizome.state.accounts.find((a) => a.account.login_name === 'reader').access.stake = true
      const stakes = []
      server.events.on('request:start', ({ request }) => {
        if (new URL(request.url).pathname === '/api/fourthought/stake') stakes.push(request.headers.get('X-Rhizome-CSRF'))
      })
      const held = holdStake()
      const flushing = outbox.flush()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      const reader = rhizome.signIn('reader')
      await session.revalidate()
      expect(session.displayName).toBe('Reader')
      held.release()
      await flushing
      expect(stakes).toHaveLength(1)
      expect(stakes).not.toContain(reader.csrf_token)
      expect(rhizome.state.entries.some((e) => e.thought === STAKE.thought)).toBe(false)
      const [left] = await stored()
      expect(left).toMatchObject({ clientId: queued.clientId, state: 'queued', attempts: 0, lastError: { kind: 'csrf' } })
    })

    it('keeps the item queued when another account signed in on the cookie', async () => {
      const queued = item({ queuedAt: '2026-12-05T09:00:00.000Z' })
      const outbox = await seeded([queued, item()])
      const stakes = requestsTo('/api/fourthought/stake')
      rhizome.signIn('reader')
      await outbox.flush()
      expect(stakes).toHaveLength(1)
      expect(useSessionStore().displayName).toBe('Reader')
      expect(rhizome.state.entries.some((e) => e.thought === STAKE.thought)).toBe(false)
      expect(outbox.items.map((i) => i.state)).toEqual(['queued', 'queued'])
      expect(outbox.items[0]).toMatchObject({ attempts: 0, lastError: { kind: 'csrf' } })
      expect((await stored()).map((i) => i.attempts)).toEqual([0, 0])
    })

    it('stops when the session ends during the flush', async () => {
      const outbox = await seeded([item({ queuedAt: '2026-12-05T09:00:00.000Z' }), item({ payload: { ...STAKE, thought: 'Second.' } })])
      const stake = useRhizome().stake
      const stakes = requestsTo('/api/fourthought/stake')
      vi.spyOn(useRhizome(), 'stake').mockImplementation(async (payload) => {
        const entry = await stake(payload)
        useSessionStore().expire()
        return entry
      })
      await outbox.flush()
      expect(stakes).toHaveLength(1)
      expect(outbox.items.map((i) => i.payload.thought)).toEqual(['Second.'])
    })

    it('auth expires the session, stops and keeps the queue', async () => {
      const outbox = await seeded([item({ queuedAt: '2026-12-05T09:00:00.000Z' }), item()])
      fail('POST /api/fourthought/stake', 401, 'log in to stake')
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.flush()
      expect(stakes).toHaveLength(1)
      expect(useSessionStore().status).toBe('anonymous')
      expect(outbox.items.map((i) => i.state)).toEqual(['queued', 'queued'])
      expect(outbox.items[0]).toMatchObject({ attempts: 0, lastError: { kind: 'auth', message: 'log in to stake' } })
      expect((await stored())[0].lastError.kind).toBe('auth')
    })

    it.each([
      ['validation', 400, 'thought required'],
      ['forbidden', 403, 'staking is not enabled for this account'],
      ['notFound', 404, 'thought not found'],
      ['csrf', 403, 'invalid CSRF token']
    ])('%s marks the item failed and goes on', async (kind, status, message) => {
      const outbox = await seeded([item({ queuedAt: '2026-12-05T09:00:00.000Z' }), item({ kind: 'vote', payload: { id: 1, verity: 1, valence: 0 } })])
      fail('POST /api/fourthought/stake', status, message)
      await outbox.flush()
      expect(outbox.items).toHaveLength(1)
      expect(outbox.items[0]).toMatchObject({ state: 'failed', attempts: 0, lastError: { kind, message } })
      expect(outbox.failedCount).toBe(1)
      expect(outbox.count).toBe(0)
      expect(rhizome.state.votes).toHaveLength(1)
      expect((await stored())[0].state).toBe('failed')
    })

    it('network counts an attempt and stops', async () => {
      const outbox = await seeded([item({ queuedAt: '2026-12-05T09:00:00.000Z' }), item({ kind: 'vote', payload: { id: 1, verity: 1, valence: 0 } })])
      offline('POST /api/fourthought/stake')
      await outbox.flush()
      expect(outbox.items).toHaveLength(2)
      expect(outbox.items[0]).toMatchObject({ state: 'queued', attempts: 1, lastError: { kind: 'network' } })
      expect(rhizome.state.votes).toHaveLength(0)
      expect((await stored())[0].attempts).toBe(1)
    })

    it('other errors count an attempt, keep the item queued and go on', async () => {
      const outbox = await seeded([item({ queuedAt: '2026-12-05T09:00:00.000Z' }), item({ kind: 'vote', payload: { id: 1, verity: 1, valence: 0 } })])
      fail('POST /api/fourthought/stake', 500, 'boom')
      await outbox.flush()
      expect(outbox.items).toHaveLength(1)
      expect(outbox.items[0]).toMatchObject({ state: 'queued', attempts: 1, lastError: { kind: 'server', message: 'boom' } })
      expect(rhizome.state.votes).toHaveLength(1)
    })

    it('records an unclassified error as server', async () => {
      const outbox = await seeded([item()])
      vi.spyOn(useRhizome(), 'stake').mockRejectedValue(new TypeError('broken'))
      await outbox.flush()
      expect(outbox.items[0]).toMatchObject({ attempts: 1, lastError: { kind: 'server', message: 'broken' } })
    })

    describe('duplicate check', () => {
      it('does not check before the first post', async () => {
        const outbox = await seeded([item()])
        const lists = requestsTo('/api/fourthought/list')
        await outbox.flush()
        expect(lists).toHaveLength(0)
      })

      it('checks a stake whose send was interrupted before its outcome was stored', async () => {
        rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 20, thought: 'Queued thought.', timestamp: '2026-12-05T10:00:02.000Z' })
        const outbox = await seeded([item({ attempts: 0, sentAt: '2026-12-05T10:00:01.000Z' })])
        const stakes = requestsTo('/api/fourthought/stake')
        const lists = requestsTo('/api/fourthought/list')
        await outbox.flush()
        expect(lists).toHaveLength(1)
        expect(stakes).toHaveLength(0)
        expect(outbox.items).toEqual([])
      })

      it('removes a stake already on the node without posting it', async () => {
        rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 20, thought: 'Queued thought.', timestamp: '2026-12-05T10:00:02.000Z' })
        const outbox = await seeded([item({ attempts: 1 })])
        const stakes = requestsTo('/api/fourthought/stake')
        const lists = requestsTo('/api/fourthought/list')
        await outbox.flush()
        expect(lists).toHaveLength(1)
        expect(stakes).toHaveLength(0)
        expect(outbox.items).toEqual([])
        expect(await stored()).toEqual([])
      })

      it('posts when no exact match exists', async () => {
        const outbox = await seeded([item({ attempts: 2 })])
        const stakes = requestsTo('/api/fourthought/stake')
        await outbox.flush()
        expect(stakes).toHaveLength(1)
        expect(outbox.items).toEqual([])
      })

      it('counts an attempt and stops when the check is offline', async () => {
        const outbox = await seeded([item({ attempts: 1 })])
        offline('GET /api/fourthought/list')
        const stakes = requestsTo('/api/fourthought/stake')
        await outbox.flush()
        expect(stakes).toHaveLength(0)
        expect(outbox.items[0]).toMatchObject({ attempts: 2, state: 'queued', lastError: { kind: 'network' } })
      })

      it('posts when the check fails otherwise', async () => {
        const outbox = await seeded([item({ attempts: 1 })])
        fail('GET /api/fourthought/list', 500, 'boom')
        const stakes = requestsTo('/api/fourthought/stake')
        await outbox.flush()
        expect(stakes).toHaveLength(1)
        expect(outbox.items).toEqual([])
      })

      it('re-sends votes without a check', async () => {
        const outbox = await seeded([item({ kind: 'vote', payload: { id: 1, verity: 1, valence: 0 }, attempts: 3 })])
        const lists = requestsTo('/api/fourthought/list')
        await outbox.flush()
        expect(lists).toHaveLength(0)
        expect(rhizome.state.votes).toHaveLength(1)
      })
    })
  })

  describe('dropQueuedVotes', () => {
    const vote = (payload, fields) => item({ kind: 'vote', payload: { verity: 1, valence: 0, ...payload }, ...fields })

    it('removes only the current queued, unsent votes for that id and peer, in storage too', async () => {
      const mine = vote({ id: 1 })
      const peer = vote({ id: 'fourthought:stake:x', peer_id: 'rhizome:peer' })
      const keep = [
        vote({ id: 2 }),
        vote({ id: 1, peer_id: 'rhizome:peer' }),
        vote({ id: 1 }, { state: 'failed', lastError: { kind: 'validation', message: 'no' } }),
        vote({ id: 1 }, { speakerId: 'spk-reader' }),
        vote({ id: 1 }, { nodeUrl: 'https://other.test' }),
        vote({ id: 'fourthought:stake:x', peer_id: 'rhizome:other' }),
        vote({ id: 1 }, { sentAt: '2026-12-05T10:01:00.000Z' }),
        item()
      ]
      const outbox = await seeded([mine, peer, ...keep])
      await outbox.dropQueuedVotes('1')
      await outbox.dropQueuedVotes('fourthought:stake:x', 'rhizome:peer')
      expect(outbox.items).toEqual(keep)
      expect(await stored()).toEqual(keep)
    })

    it('treats a missing peer like none', async () => {
      const outbox = await seeded([vote({ id: 1, peer_id: null }), vote({ id: 1 })])
      await outbox.dropQueuedVotes(1, null)
      expect(outbox.items).toEqual([])
    })
  })

  describe('retry', () => {
    it('requeues a failed item, keeps its attempts and flushes', async () => {
      const failed = item({ state: 'failed', attempts: 0, lastError: { kind: 'csrf', message: 'invalid CSRF token' } })
      const outbox = await seeded([failed])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.retry(failed.clientId)
      expect(stakes).toHaveLength(1)
      expect(outbox.items).toEqual([])
    })

    it('keeps attempts so the duplicate check still runs', async () => {
      const failed = item({ state: 'failed', attempts: 2, lastError: { kind: 'validation', message: 'no' } })
      const outbox = await seeded([failed])
      fail('POST /api/fourthought/stake', 500, 'boom')
      const lists = requestsTo('/api/fourthought/list')
      await outbox.retry(failed.clientId)
      expect(lists).toHaveLength(1)
      expect(outbox.items[0]).toMatchObject({ state: 'queued', attempts: 3, lastError: { kind: 'server' } })
    })

    it('sends an item retried after a running flush already passed it', async () => {
      const early = item({ payload: { ...STAKE, thought: 'Early.' }, queuedAt: '2026-12-05T09:00:00.000Z' })
      const late = item({ payload: { ...STAKE, thought: 'Late.' } })
      const outbox = await seeded([early, late])
      const stake = useRhizome().stake
      let retried
      let rejected = false
      vi.spyOn(useRhizome(), 'stake').mockImplementation(async (payload) => {
        if (payload.thought === 'Early.' && !rejected) {
          rejected = true
          throw new RhizomeError('validation', { message: 'no' })
        }
        if (payload.thought === 'Late.') retried = outbox.retry(early.clientId)
        return stake(payload)
      })
      await outbox.flush()
      await retried
      expect(rhizome.state.entries.map((e) => e.thought)).toEqual(expect.arrayContaining(['Early.', 'Late.']))
      expect(outbox.items).toEqual([])
    })

    it('ignores an unknown or queued item', async () => {
      const queued = item()
      const outbox = await seeded([queued])
      const stakes = requestsTo('/api/fourthought/stake')
      await outbox.retry('nope')
      await outbox.retry(queued.clientId)
      expect(stakes).toHaveLength(0)
      expect(outbox.items).toEqual([queued])
    })
  })

  describe('across contexts', () => {
    async function twoApps (items) {
      await getKV().set(KEYS.outbox, items)
      rhizome.signIn('alice')
      const a = createPinia()
      const b = createPinia()
      setActivePinia(a)
      await useSessionStore(a).init()
      await useSessionStore(b).init()
      return [useOutboxStore(a), useOutboxStore(b)]
    }

    it('two contexts flushing at once post each stake once', async () => {
      const names = stubLocks()
      const [a, b] = await twoApps([item()])
      const stakes = requestsTo('/api/fourthought/stake')
      await Promise.all([a.load(), b.load()])
      await Promise.all([a.flush(), b.flush()])
      expect(stakes).toHaveLength(1)
      expect(a.items).toEqual([])
      expect(b.items).toEqual([])
      expect(names).toContain('jot-outbox')
      expect(names).toContain('jot-outbox.items')
    })

    it('never brings back an item another context sent', async () => {
      stubLocks()
      const [a, b] = await twoApps([item()])
      await b.load()
      expect(b.items).toHaveLength(1)
      await a.flush()
      await b.enqueue('stake', { ...STAKE, thought: 'New.' })
      expect((await stored()).map((i) => i.payload.thought)).toEqual(['New.'])
      expect(b.items.map((i) => i.payload.thought)).toEqual(['New.'])
      await b.flush()
      expect(rhizome.state.entries.filter((e) => e.thought === 'Queued thought.')).toHaveLength(1)
    })

    it('never writes over storage it could not read', async () => {
      stubLocks()
      const sent = item({ payload: { ...STAKE, thought: 'Sent elsewhere.' } })
      const [a, b] = await twoApps([sent])
      await b.load()
      expect(b.items).toHaveLength(1)
      await a.flush()
      const kept = await stored()
      vi.spyOn(getKV(), 'get').mockRejectedValue(new Error('locked'))
      await b.discard(sent.clientId)
      vi.restoreAllMocks()
      expect(await stored()).toEqual(kept)
      expect(kept).toEqual([])
      expect(b.items).toEqual([])
    })

    it('refuses to queue when storage cannot be read', async () => {
      stubLocks()
      const [a, b] = await twoApps([item({ payload: { ...STAKE, thought: 'Theirs.' } })])
      await b.load()
      const before = JSON.parse(JSON.stringify(b.items))
      const kept = await stored()
      const set = vi.spyOn(getKV(), 'set')
      vi.spyOn(getKV(), 'get').mockRejectedValue(new Error('locked'))
      await expect(b.enqueue('stake', { ...STAKE, thought: 'Mine.' })).rejects.toThrow('The outbox could not be saved')
      expect(b.items).toEqual(before)
      expect(set).not.toHaveBeenCalled()
      vi.restoreAllMocks()
      expect(await stored()).toEqual(kept)
      expect(a.items).toEqual([])
    })

    it('serializes contexts in one window without navigator.locks', async () => {
      const [a, b] = await twoApps([item()])
      const stakes = requestsTo('/api/fourthought/stake')
      await Promise.all([a.flush(), b.flush()])
      expect(stakes).toHaveLength(1)
    })
  })

  describe('discard', () => {
    it('removes the item and persists', async () => {
      const keep = item()
      const drop = item({ state: 'failed', lastError: { kind: 'validation', message: 'no' } })
      const outbox = await seeded([keep, drop])
      await outbox.discard(drop.clientId)
      expect(outbox.items).toEqual([keep])
      expect(await stored()).toEqual([keep])
      await outbox.discard('nope')
      expect(outbox.items).toEqual([keep])
    })
  })
})

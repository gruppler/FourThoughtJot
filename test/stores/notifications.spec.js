import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { POLL_MS, SAFETY_MS, previewKey, useNotificationsStore } from 'src/stores/notifications.js'

beforeEach(() => atNodeOrigin())
afterEach(async () => {
  vi.useRealTimers()
  await resetApp()
})

const record = (id, fields = {}) => ({
  id,
  direction: 'in',
  status: 'unread',
  event: 'request',
  action: 'either',
  note: '',
  created_at: 1765000000,
  sender: { node_id: 'peer-1', source_id: 'src-carol', name: 'Carol' },
  target: { node_id: 'rhizome:home', thought: 'fourthought:stake:abc:1' },
  ...fields
})

// Holds every answer on `path` until `release()`.
function hold (method, path, answer) {
  const held = []
  server.use(http[method](`${NODE}${path}`, () => new Promise((resolve) => held.push(() => resolve(answer())))))
  return { held, release: () => held.splice(0).forEach((go) => go()) }
}

const requestsTo = (path) => {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === path) seen.push(Object.fromEntries(url.searchParams))
  })
  return seen
}

async function signedIn (box) {
  rhizome.signIn('alice')
  rhizome.state.feedback['spk-alice'] = box
  await useSessionStore().init()
  return useNotificationsStore()
}

describe('useNotificationsStore', () => {
  it('reads the inbox, hiding dismissed and completed items', async () => {
    const store = await signedIn({
      incoming: [record('a'), record('b', { status: 'read', event: 'reply' }), record('c', { status: 'dismissed' }), record('d', { status: 'completed' })],
      outgoing: [record('o', { direction: 'out', status: 'pending', recipients: ['Carol'] })]
    })
    await store.refresh()
    expect(store.unread).toBe(1)
    expect(store.visible.map((i) => i.id)).toEqual(['a', 'b'])
    expect(store.outgoing.map((i) => i.id)).toEqual(['o'])
  })

  it('marks an item on the node and counts it read at once', async () => {
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    await store.refresh()
    const pending = store.setStatus(store.incoming[0], 'read')
    expect(store.unread).toBe(0)
    await pending
    expect(rhizome.state.feedback['spk-alice'].incoming[0].status).toBe('read')
    await store.setStatus(store.incoming[0], 'dismissed')
    expect(store.visible).toEqual([])
  })

  it('clears a sent request', async () => {
    const store = await signedIn({ incoming: [], outgoing: [record('o', { direction: 'out', status: 'delivered' })] })
    await store.refresh()
    await store.setStatus(store.outgoing[0], 'cleared')
    expect(store.outgoing).toEqual([])
  })

  it('dismisses an opened reply or vote, and reads an opened request', () => {
    const store = useNotificationsStore()
    expect(store.openStatus(record('a', { event: 'reply' }))).toBe('dismissed')
    expect(store.openStatus(record('a', { event: 'vote' }))).toBe('dismissed')
    expect(store.openStatus(record('a'))).toBe('read')
  })

  it('polls while started, skipping a hidden page', async () => {
    const store = await signedIn({ incoming: [], outgoing: [] })
    vi.useFakeTimers()
    const refresh = vi.spyOn(store, 'refresh')
    store.start()
    store.start()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    delete document.hidden
    store.stop()
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(store.loaded).toBe(true)
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('reads the thought a request asks about once, and notes one it cannot read', async () => {
    const store = useNotificationsStore()
    const item = record('a', { target: { node_id: 'rhizome:home', thought: '2' } })
    const pending = store.loadPreview(item, ['peer-1'])
    expect(store.previews[previewKey(item)]).toBeNull()
    await pending
    expect(store.previews[previewKey(item)]).toMatchObject({ id: 2 })
    await store.loadPreview(item)
    const gone = record('b', { target: { node_id: 'rhizome:home', thought: '404' } })
    await store.loadPreview(gone)
    expect(store.previews[previewKey(gone)]).toBe(false)
    store.reset()
    expect(store.previews).toEqual({})
  })

  it('forgets everything on reset, ignoring a read still out', async () => {
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    const read = store.refresh()
    store.reset()
    await read
    expect(store.incoming).toEqual([])
    expect(store.unread).toBe(0)
    expect(store.loaded).toBe(false)
  })
  it('keys a notification by the thought it is about, and has no key without one', () => {
    expect(previewKey(record('a'))).toBe('rhizome:home|fourthought:stake:abc:1')
    expect(previewKey(record('a', { target: { thought: '7' } }))).toBe('|7')
    expect(previewKey(record('a', { target: null }))).toBeNull()
    expect(previewKey(null)).toBeNull()
  })

  it('reads lists the node leaves out as empty, and an unread count it leaves out as none', async () => {
    server.use(http.get(`${NODE}/api/feedback`, () => HttpResponse.json({ incoming: 'none' })))
    const store = await signedIn({ incoming: [], outgoing: [] })
    await store.refresh()
    expect(store.loaded).toBe(true)
    expect(store.incoming).toEqual([])
    expect(store.outgoing).toEqual([])
    expect(store.unread).toBe(0)
  })

  it('keeps a failed read, and clears it once a read succeeds', async () => {
    server.use(http.get(`${NODE}/api/feedback`, () => HttpResponse.json({ error: 'boom' }, { status: 500 }), { once: true }))
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    await store.refresh()
    expect(store.error).toMatchObject({ kind: 'server' })
    expect(store.loaded).toBe(false)
    await store.refresh()
    expect(store.error).toBeNull()
    expect(store.unread).toBe(1)
  })

  it('ignores a failed read that ends after a reset', async () => {
    const store = await signedIn({ incoming: [], outgoing: [] })
    const answer = hold('get', '/api/feedback', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const read = store.refresh()
    await vi.waitFor(() => expect(answer.held).toHaveLength(1))
    store.reset()
    answer.release()
    await read
    expect(store.error).toBeNull()
  })

  it('marks one item, leaving the others as they are, also when the node answers without the item', async () => {
    const store = await signedIn({ incoming: [record('a'), record('b')], outgoing: [] })
    await store.refresh()
    server.use(http.post(`${NODE}/api/feedback/:id`, () => {
      rhizome.state.feedback['spk-alice'].incoming[0].status = 'read'
      return HttpResponse.json({ ok: true })
    }, { once: true }))
    await store.setStatus(store.incoming[0], 'read')
    expect(store.incoming.map((i) => [i.id, i.status])).toEqual([['a', 'read'], ['b', 'unread']])
    expect(store.unread).toBe(1)
  })

  it('reads the inbox again after a failed mark, which puts the item back', async () => {
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    await store.refresh()
    server.use(http.post(`${NODE}/api/feedback/:id`, () => HttpResponse.json({ error: 'boom' }, { status: 500 }), { once: true }))
    await store.setStatus(store.incoming[0], 'read')
    expect(store.incoming[0].status).toBe('unread')
    expect(store.unread).toBe(1)
  })

  it('applies nothing from a mark that ends after a reset, and does not read the inbox again', async () => {
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    await store.refresh()
    const reads = requestsTo('/api/feedback')
    const marks = hold('post', '/api/feedback/:id', () => HttpResponse.json(record('a', { status: 'read' })))
    const marking = store.setStatus(store.incoming[0], 'read')
    await vi.waitFor(() => expect(marks.held).toHaveLength(1))
    store.reset()
    marks.release()
    await marking
    expect(store.incoming).toEqual([])
    expect(reads).toEqual([])
  })

  it('ignores a failed mark that ends after a reset', async () => {
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    await store.refresh()
    const marks = hold('post', '/api/feedback/:id', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const marking = store.setStatus(store.incoming[0], 'read')
    await vi.waitFor(() => expect(marks.held).toHaveLength(1))
    store.reset()
    marks.release()
    await marking
    expect(store.error).toBeNull()
  })

  it('reads a thought on a peer through that peer', async () => {
    const store = useNotificationsStore()
    const threads = requestsTo('/api/fourthought/thread')
    const item = record('a', { target: { node_id: 'peer-1', thought: '2' } })
    await store.loadPreview(item, ['peer-1'])
    expect(threads[0]).toMatchObject({ id: '2', peer_id: 'peer-1' })
  })

  it('notes a thought the thread does not hold as unreadable', async () => {
    server.use(http.get(`${NODE}/api/fourthought/thread`, () => HttpResponse.json({ focus_id: 9, nodes: [{ id: 1 }] })))
    const store = useNotificationsStore()
    const item = record('a', { target: { node_id: 'rhizome:home', thought: '9' } })
    await store.loadPreview(item)
    expect(store.previews[previewKey(item)]).toBe(false)
  })

  it('keeps nothing from a preview that ends after a reset', async () => {
    const store = useNotificationsStore()
    const answer = hold('get', '/api/fourthought/thread', () => HttpResponse.json({ focus_id: 2, nodes: [{ id: 2 }] }))
    const item = record('a', { target: { node_id: 'rhizome:home', thought: '2' } })
    const loading = store.loadPreview(item)
    await vi.waitFor(() => expect(answer.held).toHaveLength(1))
    store.reset()
    answer.release()
    await loading
    expect(store.previews).toEqual({})
  })

  it('keeps nothing from a failed preview that ends after a reset', async () => {
    const store = useNotificationsStore()
    const answer = hold('get', '/api/fourthought/thread', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const item = record('a', { target: { node_id: 'rhizome:home', thought: '2' } })
    const loading = store.loadPreview(item)
    await vi.waitFor(() => expect(answer.held).toHaveLength(1))
    store.reset()
    answer.release()
    await loading
    expect(store.previews).toEqual({})
  })
  it('shares one read between refreshes made while it is out', async () => {
    const store = await signedIn({ incoming: [record('a')], outgoing: [] })
    const reads = requestsTo('/api/feedback')
    await Promise.all([store.refresh(), store.refresh()])
    expect(reads).toHaveLength(1)
    expect(store.unread).toBe(1)
  })

  describe('with the node\'s events', () => {
    let sockets
    class FakeSocket {
      constructor () { this.readyState = 0; sockets.push(this) }
      open () { this.readyState = 1; this.onopen() }
      say (type) { this.onmessage({ data: JSON.stringify({ type }) }) }
      close () { this.readyState = 3; this.onclose?.() }
    }

    async function started (features) {
      sockets = []
      vi.stubGlobal('WebSocket', FakeSocket)
      rhizome.state.features = features
      const store = await signedIn({ incoming: [], outgoing: [] })
      const seen = requestsTo('/api/feedback')
      vi.useFakeTimers({ shouldAdvanceTime: true })
      store.start()
      await vi.waitFor(() => expect(sockets).toHaveLength(1))
      sockets[0].open()
      await vi.advanceTimersByTimeAsync(1000)
      await vi.waitFor(() => expect(store.loaded).toBe(true))
      seen.length = 0
      return { store, seen }
    }
    afterEach(() => vi.unstubAllGlobals())

    it('reads when told of a change, and otherwise only once in a while', async () => {
      const { store, seen } = await started(['feed_events', 'activity_events'])
      await vi.advanceTimersByTimeAsync(POLL_MS * 4)
      sockets[0].say('heartbeat')
      await vi.advanceTimersByTimeAsync(1000)
      expect(seen).toHaveLength(0)

      for (const type of ['activity', 'changed']) {
        seen.length = 0
        sockets[0].say(type)
        sockets[0].say(type)
        await vi.advanceTimersByTimeAsync(1000)
        await vi.waitFor(() => expect(seen).toHaveLength(1))
      }

      seen.length = 0
      await vi.advanceTimersByTimeAsync(SAFETY_MS + POLL_MS)
      expect(seen).toHaveLength(1)

      // The connection lost: back to asking.
      sockets[0].close()
      seen.length = 0
      await vi.advanceTimersByTimeAsync(POLL_MS)
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0))
      store.stop()
    })

    it('reads again for a change that came during a read', async () => {
      const { store } = await started(['feed_events', 'activity_events'])
      const slow = hold('get', '/api/feedback', () => HttpResponse.json({ incoming: [], outgoing: [], unread: 0 }))
      store.refresh()
      await vi.waitFor(() => expect(slow.held).toHaveLength(1))
      sockets[0].say('activity')
      await vi.advanceTimersByTimeAsync(1000)
      expect(slow.held).toHaveLength(1)
      slow.release()
      await vi.waitFor(() => expect(slow.held).toHaveLength(1))
      slow.release()
      store.stop()
    })

    it('keeps asking a node that tells only of thoughts', async () => {
      const { store, seen } = await started(['feed_events'])
      await vi.advanceTimersByTimeAsync(POLL_MS)
      await vi.waitFor(() => expect(seen).toHaveLength(1))
      store.stop()
      expect(sockets[0].readyState).toBe(3)
    })
  })
})

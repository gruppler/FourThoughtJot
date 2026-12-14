import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { POLL_MS, previewKey, useNotificationsStore } from 'src/stores/notifications.js'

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
})

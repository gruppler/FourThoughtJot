import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useFeedStore } from 'src/stores/feed.js'
import { feedKey, feedScrollBehavior, placeKey } from 'src/composables/feed-scroll.js'

setActivePinia(createPinia())
afterEach(() => useFeedStore().reset())

const at = (path, query = {}) => ({ path, query })
const behavior = feedScrollBehavior(['/', '/compose'])

describe('feedKey', () => {
  it('names one list of filters however its query is spelled', () => {
    expect(feedKey({ type: 'question', text: 'draft' })).toBe(feedKey({ type: 'question' }))
    expect(feedKey({})).toBe(feedKey(undefined))
    expect(feedKey({ type: 'question' })).not.toBe(feedKey({}))
  })
})

describe('feedScrollBehavior', () => {
  it('leaves the feed where it is when the compose dialog opens or closes', () => {
    expect(behavior(at('/compose', { type: 'question' }), at('/', { type: 'question' }))).toBe(false)
    expect(behavior(at('/'), at('/compose', { text: 'hi' }))).toBe(false)
  })

  it('leaves the scrolling to the feed when returning to a list it left part-way down', () => {
    useFeedStore().anchors[placeKey({})] = { ids: ['3'], offset: 0 }
    expect(behavior(at('/'), at('/t/3'), { left: 0, top: 900 })).toBe(false)
    expect(behavior(at('/', { type: 'question' }), at('/'))).toEqual({ left: 0, top: 0 })
  })

  it('goes to the top of new filters and other pages, or to where the browser kept them', () => {
    expect(behavior(at('/', { type: 'question' }), at('/'))).toEqual({ left: 0, top: 0 })
    expect(behavior(at('/t/3'), at('/'))).toEqual({ left: 0, top: 0 })
    expect(behavior(at('/chat'), at('/t/3'), { left: 0, top: 120 })).toEqual({ left: 0, top: 120 })
  })

  it('keeps a place for its own history entry: the feed opened anew starts at the top', () => {
    const entry = (position) => vi.stubGlobal('history', { state: { position } })
    entry(4)
    useFeedStore().anchors[placeKey({})] = { ids: ['3'], offset: 0 }
    expect(behavior(at('/'), at('/t/3'), { left: 0, top: 900 })).toBe(false)
    entry(6)
    expect(placeKey({})).not.toBe(placeKey({}, 4))
    expect(behavior({ path: '/', query: {} }, { path: '/t/3', query: {} })).toEqual({ left: 0, top: 0 })
    vi.unstubAllGlobals()
  })

  it('forgets every place on reset', () => {
    const feed = useFeedStore()
    feed.anchors[feedKey({})] = { ids: ['3'], offset: 0 }
    feed.reset()
    expect(feed.anchors).toEqual({})
  })
})

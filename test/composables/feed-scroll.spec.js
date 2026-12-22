import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useFeedStore } from 'src/stores/feed.js'
import { memoryRouter, plugins } from '../helpers/app.js'
import { MAX_RESTORE_PAGES, feedKey, feedScrollBehavior, placeKey, useFeedScroll } from 'src/composables/feed-scroll.js'

beforeEach(() => setActivePinia(createPinia()))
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

describe('feedScrollBehavior around dialogs and pages that place themselves', () => {
  it('leaves the page where it is when only a dialog in the hash opens or closes', () => {
    expect(behavior({ path: '/t/3', query: { peer: 'p' }, hash: '#review' }, { path: '/t/3', query: { peer: 'p' }, hash: '' }, { left: 0, top: 50 })).toBe(false)
    // The same hash on another query is a move.
    expect(behavior({ path: '/chat', query: {}, hash: '#review' }, { path: '/chat', query: { peer: 'p' }, hash: '#review' }, { left: 0, top: 50 })).toEqual({ left: 0, top: 50 })
  })

  it('leaves the scrolling to a page that places the reader itself', () => {
    expect(behavior({ path: '/chat', query: {}, meta: { placesItself: true } }, at('/'), { left: 0, top: 50 })).toBe(false)
  })
})

describe('useFeedScroll', () => {
  let wrapper
  let scroll
  let scrollTo

  // The feed's thoughts laid out from `top` (page coordinates), 100px each, under a 50px bar.
  function layout (ids, top) {
    document.body.querySelectorAll('[data-entry-id]').forEach((el) => el.remove())
    for (const [i, id] of ids.entries()) {
      const el = document.createElement('div')
      el.dataset.entryId = id
      el.getBoundingClientRect = () => ({ top: top + i * 100 - window.scrollY, bottom: top + (i + 1) * 100 - window.scrollY })
      document.body.append(el)
    }
  }

  // The feed at `/` (and its filters), with the bar given as an element or, as a QToolbar gives it, a component.
  async function open (path = '/', { asComponent = false, feedPaths = ['/', '/compose'] } = {}) {
    const barEl = document.createElement('div')
    barEl.style.top = '0px'
    Object.defineProperty(barEl, 'offsetHeight', { value: 50 })
    document.body.append(barEl)
    const Feed = defineComponent({
      setup () {
        const bar = ref(asComponent ? { $el: barEl } : barEl)
        scroll = useFeedScroll({ bar, route: useRoute(), feedPaths })
        return () => h('div', 'feed')
      }
    })
    const router = memoryRouter([
      { path: '/', component: Feed },
      { path: '/compose', component: Feed },
      { path: '/t/:id', component: { render: () => h('p', 'thread') } }
    ])
    await router.push(path)
    wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await flushPromises()
    return router
  }

  beforeEach(() => {
    scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    vi.stubGlobal('scrollY', 0)
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  // Leaves the feed part-way down: thought 4 starts 20px under the bar.
  async function leaveAtFour (router, to = '/t/4') {
    vi.stubGlobal('scrollY', 330)
    layout(['1', '2', '3', '4', '5', '6'], 100)
    await router.push(to)
    await flushPromises()
  }

  it('returns to the thought that was at the top, though new thoughts came in above it', async () => {
    const router = await open()
    await leaveAtFour(router)
    expect(useFeedStore().anchors[placeKey({})]).toEqual({ ids: ['4', '5', '6'], offset: 20 })
    vi.stubGlobal('scrollY', 0)
    layout(['0', '1', '2', '3', '4', '5', '6'], 100)
    router.back()
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 430, left: 0 }))
    expect(scroll.restoring.value).toBe(false)
  })

  it('reads the top of the view from a bar given as a component', async () => {
    const router = await open('/', { asComponent: true })
    await leaveAtFour(router)
    expect(useFeedStore().anchors[placeKey({})]).toEqual({ ids: ['4', '5', '6'], offset: 20 })
  })

  it('keeps no place for a reader at the very top, who stays there', async () => {
    const feed = useFeedStore()
    feed.anchors[placeKey({})] = { ids: ['9'], offset: 0 }
    const router = await open()
    layout(['1', '2'], 100)
    await router.push('/t/1')
    expect(feed.anchors[placeKey({})]).toBeUndefined()
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
    await flushPromises()
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scroll.restoring.value).toBe(false)
  })

  it('waits for the list to load, then loads more pages until the thought shows', async () => {
    const feed = useFeedStore()
    feed.anchors[placeKey({})] = { ids: ['9'], offset: 10 }
    feed.loading = true
    feed.nextCursor = 'c1'
    layout(['1', '2', '3'], 100)
    const loadMore = vi.spyOn(feed, 'loadMore').mockImplementation(async () => {
      layout(['1', '2', '3', '4', '5', '6', '7', '8', '9'], 100)
    })
    await open()
    expect(scroll.restoring.value).toBe(true)
    expect(loadMore).not.toHaveBeenCalled()
    feed.loading = false
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 100 + 800 - 50 - 10, left: 0 }))
    expect(loadMore).toHaveBeenCalledTimes(1)
    expect(scroll.restoring.value).toBe(false)
  })

  it(`stops looking at the end of the list, on an error, or after ${MAX_RESTORE_PAGES} more pages`, async () => {
    const feed = useFeedStore()
    feed.anchors[placeKey({})] = { ids: ['9'], offset: 0 }
    layout(['1', '2'], 100)
    const loadMore = vi.spyOn(feed, 'loadMore').mockResolvedValue()
    await open()
    await scroll.restore({})
    expect(loadMore).not.toHaveBeenCalled()

    feed.nextCursor = 'c1'
    feed.error = { kind: 'network', message: 'offline' }
    await scroll.restore({})
    expect(loadMore).not.toHaveBeenCalled()

    feed.error = null
    await scroll.restore({})
    expect(loadMore).toHaveBeenCalledTimes(MAX_RESTORE_PAGES)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scroll.restoring.value).toBe(false)
  })

  it('gives way to a newer return, or to leaving, while it waits', async () => {
    const feed = useFeedStore()
    feed.anchors[placeKey({})] = { ids: ['2'], offset: 0 }
    layout(['1', '2'], 100)
    const router = await open()
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1))

    feed.loading = true
    const older = scroll.restore({})
    const newer = scroll.restore({})
    expect(scroll.restoring.value).toBe(true)
    feed.loading = false
    await Promise.all([older, newer])
    expect(scrollTo).toHaveBeenCalledTimes(2)
    expect(scroll.restoring.value).toBe(false)

    feed.loading = true
    const left = scroll.restore({})
    const restoring = scroll.restoring
    await router.push('/t/2')
    feed.loading = false
    await left
    expect(scrollTo).toHaveBeenCalledTimes(2)
    // The page it ran for is gone; it leaves its flag to no one.
    expect(restoring.value).toBe(true)
  })

  it("keeps each list of filters' own place as the filters change", async () => {
    const router = await open()
    vi.stubGlobal('scrollY', 330)
    layout(['1', '2', '3', '4', '5', '6'], 100)
    await router.push('/?type=question')
    await flushPromises()
    expect(useFeedStore().anchors[placeKey({})]).toEqual({ ids: ['4', '5', '6'], offset: 20 })
    // The question list has no place, so nothing moves.
    expect(scrollTo).not.toHaveBeenCalled()
    // The compose dialog's draft is not a filter: nothing is saved or restored.
    await router.push('/?type=question&text=draft')
    await flushPromises()
    expect(useFeedStore().anchors[placeKey({ type: 'question' })]).toBeUndefined()

    vi.stubGlobal('scrollY', 0)
    layout(['1', '2', '3', '4', '5', '6'], 100)
    await router.push('/')
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 330, left: 0 }))
  })

  it('puts back a place only on the routes it is told show the feed', async () => {
    const feed = useFeedStore()
    feed.anchors[placeKey({ type: 'question' })] = { ids: ['1'], offset: 0 }
    feed.anchors[placeKey({ type: 'reflection' })] = { ids: ['1'], offset: 0 }
    layout(['1', '2'], 100)
    const router = await open('/', { feedPaths: ['/'] })
    await router.push('/compose?type=question')
    await flushPromises()
    expect(scrollTo).not.toHaveBeenCalled()
    await router.push('/?type=reflection')
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 50, left: 0 }))
  })
})

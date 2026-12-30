import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useRepliesSeenStore } from 'src/stores/replies-seen.js'
import { activityOf } from 'src/utils/merge-feeds.js'
import { REST_MS } from 'src/composables/feed-visit.js'
import FeedPage from 'src/pages/FeedPage.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)

const HEIGHT = 200
const VIEW = 768
let real

// Ten thoughts by someone else, an hour apart, laid out 200px each.
beforeEach(() => {
  atNodeOrigin()
  localStorage.clear()
  rhizome.state.features = ['feed_position']
  const [one] = rhizome.state.entries
  rhizome.state.entries = Array.from({ length: 10 }, (_, i) => ({
    ...one, id: i + 1, thought: `Thought ${i + 1}`, type: 'statement', reply_to: null, references: [], speaker_id: 'spk-reader', timestamp: hour(i + 1)
  }))
  Object.defineProperty(window, 'innerHeight', { value: VIEW, configurable: true })
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 10 * HEIGHT, configurable: true })
  window.scrollY = 0
  real = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function () {
    const at = [...document.querySelectorAll('[data-entry-id]')].indexOf(this)
    const top = at < 0 ? 0 : at * HEIGHT - window.scrollY
    return { top, bottom: top + HEIGHT, left: 0, right: 0, width: 0, height: HEIGHT }
  }
  window.scrollTo = vi.fn(({ top }) => scrollTo(top))
})
afterEach(async () => {
  HTMLElement.prototype.getBoundingClientRect = real
  delete document.documentElement.scrollHeight
  vi.useRealTimers()
  await resetApp()
})

function hour (n) { return `2026-12-01T${String(n).padStart(2, '0')}:00:00Z` }
const saved = () => rhizome.state.feedPositions['spk-alice']
const position = (seen, place = seen) => { rhizome.state.feedPositions['spk-alice'] = { seen: hour(seen), place: hour(place) } }
const at = (n) => new Date(hour(n)).toISOString()

async function scrollTo (top) {
  window.scrollY = top
  window.dispatchEvent(new Event('scroll'))
  await new Promise((resolve) => requestAnimationFrame(resolve))
  await flushPromises()
}

async function open () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/', component: FeedPage }, { path: '/t/:id', component: { render: () => null } }])
  await router.push('/')
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await vi.waitFor(() => expect(useFeedStore().visited).toBe(true))
  await flushPromises()
  await nextTick()
  return { wrapper, router }
}
const button = (wrapper) => wrapper.find('[data-test="continue"]')
const under = (wrapper) => wrapper.find('[data-test="read-line"]').element.nextElementSibling.dataset.entryId

describe('a visit to the feed', () => {
  it('has nothing new the first time, and is caught up at once', async () => {
    const { wrapper } = await open()
    expect(wrapper.find('[data-test="read-line"]').exists()).toBe(false)
    expect(button(wrapper).exists()).toBe(false)
    await vi.waitFor(() => expect(saved().seen).toBe(at(10)))
  })

  it('draws the line under what is new, and counts it seen only once the reader comes down to it', async () => {
    position(3)
    const { wrapper } = await open()
    expect(under(wrapper)).toBe('3')
    expect(button(wrapper).text()).toBe('7 new · Continue where you left off')
    expect(saved().seen).toBe(hour(3))
    await scrollTo(300)
    expect(saved().seen).toBe(hour(3))
    await scrollTo(7 * HEIGHT - VIEW + 50)
    await vi.waitFor(() => expect(saved().seen).toBe(at(10)))
    // The line stays for the rest of the visit.
    expect(under(wrapper)).toBe('3')
    await vi.waitFor(() => expect(button(wrapper).exists()).toBe(false))
  })

  it('continues at the place left, further down than the line, without counting what it skips as seen', async () => {
    position(6, 2)
    const { wrapper } = await open()
    expect(under(wrapper)).toBe('6')
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 8 * HEIGHT - 12, left: 0 })
    await vi.waitFor(() => expect(button(wrapper).exists()).toBe(false))
    expect(saved().seen).toBe(hour(6))
    // Going back up past the line is not enough; through to the top is.
    await scrollTo(500)
    expect(saved().seen).toBe(hour(6))
    await scrollTo(0)
    await vi.waitFor(() => expect(saved().seen).toBe(at(10)))
  })

  it('offers nothing where the new thoughts and the place all show', async () => {
    position(9)
    const { wrapper } = await open()
    expect(under(wrapper)).toBe('9')
    expect(button(wrapper).exists()).toBe(false)
    await vi.waitFor(() => expect(saved().seen).toBe(at(10)))
  })

  it('leaves out the reader\'s own thoughts, and threads whose replies they have read', async () => {
    position(8)
    for (const id of [9, 10]) rhizome.state.entries.find((entry) => entry.id === id).speaker_id = 'spk-alice'
    const { wrapper } = await open()
    expect(wrapper.find('[data-test="read-line"]').exists()).toBe(false)
    const feed = useFeedStore()
    const thread = { ...feed.byId[2], last_reply_at: new Date().toISOString() }
    feed.byId[10] = { ...thread, id: 10, last_activity: thread.last_reply_at }
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    useRepliesSeenStore().markSeen(10)
    expect(activityOf(feed.byId[10])).toBeGreaterThan(feed.since)
    expect(feed.news.count).toBe(0)
    Date.now.mockRestore()
  })

  it('saves the place once scrolling rests, and not for merely opening the feed', async () => {
    position(10, 4)
    await open()
    window.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => setTimeout(resolve, REST_MS + 50))
    expect(saved().place).toBe(hour(4))
    await scrollTo(5 * HEIGHT)
    await vi.waitFor(() => expect(saved().place).toBe(at(5)), { timeout: REST_MS + 500 })
  })

  it('moves the line under thoughts put on top meanwhile, and still waits for the older ones to be read', async () => {
    position(3)
    const { wrapper } = await open()
    rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 11, thought: 'Thought 11', timestamp: hour(11) })
    const feed = useFeedStore()
    await feed.checkNew()
    await feed.showNew()
    await flushPromises()
    expect(under(wrapper)).toBe('10')
    await scrollTo(100)
    expect(saved().seen).toBe(hour(3))
    await scrollTo(8 * HEIGHT - VIEW + 50)
    await vi.waitFor(() => expect(saved().seen).toBe(at(11)))
  })

  it('leaves a filtered list out of it', async () => {
    position(3)
    const { wrapper, router } = await open()
    await router.push({ path: '/', query: { type: 'statement' } })
    await flushPromises()
    expect(useFeedStore().unfiltered).toBe(false)
    expect(wrapper.find('[data-test="read-line"]').exists()).toBe(false)
    expect(button(wrapper).exists()).toBe(false)
    await scrollTo(1500)
    expect(saved()).toEqual({ seen: hour(3), place: hour(3) })
  })
})

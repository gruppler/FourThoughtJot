import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDialog, QPageSticky, QTooltip } from 'quasar'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useFeedStore } from 'src/stores/feed.js'
import FeedPage from 'src/pages/FeedPage.vue'
import { resetOnSessionChange } from 'src/stores/reset-on-session.js'
import FeedFilters from 'src/components/FeedFilters.vue'
import ThoughtCard from 'src/components/ThoughtCard.vue'
import ComposeDialog from 'src/components/ComposeDialog.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const Stub = { name: 'Stub', render: () => null }

async function mountFeed ({ settle = true } = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/', component: FeedPage },
    { path: '/t/:id', component: Stub }
  ])
  await router.push('/')
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
  if (settle) await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const cards = (wrapper) => wrapper.findAllComponents(ThoughtCard)
const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

describe('FeedPage', () => {
  it('is a q-page that lists the root thoughts and loads the peers', async () => {
    const { wrapper } = await mountFeed()
    expect(wrapper.find('.q-page').exists()).toBe(true)
    expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([3, 1])
    expect(useFeedStore().peers).toHaveLength(1)
    expect(find(wrapper, 'skeleton').exists()).toBe(false)
    expect(find(wrapper, 'empty').exists()).toBe(false)
  })

  it('shows skeletons while a fresh page loads', async () => {
    let release
    server.use(...rhizome({
      'GET /api/fourthought/list': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ entries: [], next_cursor: null }))
      })
    }))
    const { wrapper } = await mountFeed({ settle: false })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(wrapper.findAll('[data-test="skeleton"]').length).toBeGreaterThan(0)
    expect(wrapper.find('.q-skeleton').exists()).toBe(true)
    release()
    await vi.waitFor(() => expect(find(wrapper, 'skeleton').exists()).toBe(false))
  })

  it('passes filter changes to the store', async () => {
    const { wrapper } = await mountFeed()
    const setFilters = vi.spyOn(useFeedStore(), 'setFilters')
    wrapper.findComponent(FeedFilters).vm.$emit('change', { type: 'question' })
    await flushPromises()
    expect(setFilters).toHaveBeenCalledWith({ type: 'question' })
    expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([3])
  })

  it('loads more while a cursor exists', async () => {
    const { wrapper } = await mountFeed()
    const more = find(wrapper, 'load-more')
    expect(more.exists()).toBe(true)
    await more.trigger('click')
    await flushPromises()
    expect(find(wrapper, 'load-more').exists()).toBe(false)
  })

  it('says when nothing matches the filters, or nothing exists', async () => {
    const { wrapper } = await mountFeed()
    await useFeedStore().setFilters({ q: 'no such thought' })
    await flushPromises()
    expect(find(wrapper, 'empty').text()).toBe('No thoughts match these filters')
    rhizome.state.entries = []
    await useFeedStore().setFilters({ q: '' })
    await flushPromises()
    expect(find(wrapper, 'empty').text()).toBe('No thoughts yet')
  })

  it('shows an error with Retry', async () => {
    fail('GET /api/fourthought/list', 500, 'boom')
    const { wrapper } = await mountFeed()
    const banner = find(wrapper, 'error')
    expect(banner.text()).toContain('Could not load the feed')
    expect(banner.text()).toContain('boom')
    expect(find(wrapper, 'empty').exists()).toBe(false)
    server.resetHandlers()
    await find(wrapper, 'retry').trigger('click')
    await flushPromises()
    expect(find(wrapper, 'error').exists()).toBe(false)
    expect(cards(wrapper)).toHaveLength(2)
  })

  describe('offline', () => {
    it('shows the saved page as possibly out of date', async () => {
      await getKV().set(KEYS.feedLastPage, { speakerId: 'spk-alice', nodeUrl: NODE, entries: [{ id: 1, thought: 'Saved thought.' }], nextCursor: 'x' })
      server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.error() }))
      const { wrapper } = await mountFeed()
      await vi.waitFor(() => expect(find(wrapper, 'offline').exists()).toBe(true))
      expect(find(wrapper, 'offline').text()).toBe("Can't reach your node. These thoughts may be out of date.")
      expect(cards(wrapper).map((c) => c.props('entry').thought)).toEqual(['Saved thought.'])
      expect(find(wrapper, 'load-more').exists()).toBe(false)
      expect(find(wrapper, 'empty').exists()).toBe(false)
    })

    it('says so when nothing was saved', async () => {
      server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.error() }))
      const { wrapper } = await mountFeed()
      await vi.waitFor(() => expect(find(wrapper, 'offline').exists()).toBe(true))
      expect(find(wrapper, 'offline').text()).toBe("Can't reach your node, and no saved feed is available.")
      expect(find(wrapper, 'empty').exists()).toBe(false)
    })

    it('says filtered results need the node', async () => {
      await getKV().set(KEYS.feedLastPage, { speakerId: 'spk-alice', nodeUrl: NODE, entries: [{ id: 1, thought: 'Saved thought.' }] })
      const { wrapper } = await mountFeed()
      server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.error() }))
      wrapper.findComponent(FeedFilters).vm.$emit('change', { type: 'question' })
      await vi.waitFor(() => expect(find(wrapper, 'offline').exists()).toBe(true))
      expect(find(wrapper, 'offline').text()).toBe("Can't reach your node. Filtered results aren't available offline.")
      expect(cards(wrapper)).toHaveLength(0)
      expect(find(wrapper, 'empty').exists()).toBe(false)
    })
  })

  describe('card events', () => {
    it('opens a local thread', async () => {
      const { router, wrapper } = await mountFeed()
      cards(wrapper)[0].vm.$emit('open', { id: 3 })
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/t/3')
    })

    it('opens a remote thread with its peer, encoding the id', async () => {
      const { router, wrapper } = await mountFeed()
      cards(wrapper)[0].vm.$emit('open', { id: 'fourthought:stake:a/b', remote: true, peer_id: 'rhizome:peer' })
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/t/fourthought%3Astake%3Aa%2Fb?peer=rhizome:peer')
      expect(router.currentRoute.value.params.id).toBe('fourthought:stake:a/b')
      expect(router.currentRoute.value.query.peer).toBe('rhizome:peer')
    })

    it('opens the thread to vote', async () => {
      const { router, wrapper } = await mountFeed()
      cards(wrapper)[1].vm.$emit('vote', { id: 1 })
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/t/1?vote=1')
    })

    it('opens a remote thread to vote', async () => {
      const { router, wrapper } = await mountFeed()
      cards(wrapper)[1].vm.$emit('vote', { id: 's', remote: true, peer_id: 'peer-1' })
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ peer: 'peer-1', vote: '1' })
    })

    it('replies in the compose dialog, without navigating', async () => {
      const { router, wrapper } = await mountFeed()
      const composer = useComposerStore()
      const setReplyTarget = vi.spyOn(composer, 'setReplyTarget')
      const push = vi.spyOn(router, 'push')
      const entry = cards(wrapper)[1].props('entry')
      expect(wrapper.findComponent(ComposeDialog).props('modelValue')).toBe(false)
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      expect(setReplyTarget).toHaveBeenCalledWith(entry)
      expect(wrapper.findComponent(ComposeDialog).findComponent(QDialog).props('modelValue')).toBe(true)
      expect(composer.draft.reply_to).toBe(1)
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="reply-target"]')?.textContent).toContain(entry.thought))
      expect(push).not.toHaveBeenCalled()
      expect(router.currentRoute.value.fullPath).toBe('/')
    })

    it('drops the reply target when the reply is closed without a stake', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      cards(wrapper)[1].vm.$emit('reply', cards(wrapper)[1].props('entry'))
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="reply-target"]')).not.toBeNull())
      document.body.querySelector('[data-test="compose-close"]').click()
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="compose-dialog"]')).toBeNull())
      expect(composer.draft.reply_to).toBeNull()
      await wrapper.find('[data-test="compose"]').trigger('click')
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="compose-dialog"]')).not.toBeNull())
      expect(document.body.querySelector('[data-test="reply-target"]')).toBeNull()
      expect(composer.draft.reply_to).toBeNull()
    })

    it('keeps the reply target while a stake is in flight', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      cards(wrapper)[1].vm.$emit('reply', cards(wrapper)[1].props('entry'))
      await flushPromises()
      composer.staking = true
      wrapper.findComponent(ComposeDialog).findComponent(QDialog).vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(composer.draft.reply_to).toBe(1)
    })

    it('keeps the reply target after a stake from the reply', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      cards(wrapper)[1].vm.$emit('reply', cards(wrapper)[1].props('entry'))
      await flushPromises()
      const setReplyTarget = vi.spyOn(composer, 'setReplyTarget')
      wrapper.findComponent(ComposeDialog).vm.$emit('done')
      await flushPromises()
      wrapper.findComponent(ComposeDialog).findComponent(QDialog).vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(setReplyTarget).not.toHaveBeenCalled()
    })

    it('keeps the draft when the compose button\'s dialog is closed', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      composer.setReplyTarget({ id: 7 })
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      wrapper.findComponent(ComposeDialog).findComponent(QDialog).vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(composer.draft.reply_to).toBe(7)
    })
  })

  describe('compose button', () => {
    it('floats at the bottom right, named and explained', async () => {
      const { wrapper } = await mountFeed()
      const sticky = wrapper.findComponent(QPageSticky)
      expect(sticky.props('position')).toBe('bottom-right')
      const fab = sticky.find('[data-test="compose"]')
      expect(fab.attributes('aria-label')).toBe('Compose')
      expect(fab.classes()).toEqual(expect.arrayContaining(['q-btn--fab', 'bg-primary', 'text-on-primary']))
      sticky.findComponent(QTooltip).vm.show()
      await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Compose'))
    })

    it('opens the compose dialog without navigating', async () => {
      const { router, wrapper } = await mountFeed()
      const push = vi.spyOn(router, 'push')
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(ComposeDialog).props('modelValue')).toBe(true)
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="compose-dialog"]')).not.toBeNull())
      expect(push).not.toHaveBeenCalled()
      expect(router.currentRoute.value.fullPath).toBe('/')
    })

    it('closes the dialog in place', async () => {
      const { router, wrapper } = await mountFeed()
      const replace = vi.spyOn(router, 'replace')
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      wrapper.findComponent(ComposeDialog).vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(wrapper.findComponent(ComposeDialog).props('modelValue')).toBe(false)
      expect(replace).not.toHaveBeenCalled()
    })
  })

  it('loads the peers once per mount', async () => {
    const loadPeers = vi.spyOn(useFeedStore(), 'loadPeers')
    const { router, wrapper } = await mountFeed()
    expect(loadPeers).toHaveBeenCalledTimes(1)
    await useFeedStore().setFilters({ q: 'x' })
    await useFeedStore().load()
    expect(loadPeers).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await flushPromises()
    expect(loadPeers).toHaveBeenCalledTimes(2)
  })

  it('names the peer of a remote card', async () => {
    const { wrapper } = await mountFeed()
    await useFeedStore().setFilters({ source: { peer: 'peer-1' } })
    await flushPromises()
    expect(cards(wrapper).map((c) => c.props('peerName'))).toEqual(['Peer One'])
    useFeedStore().peers = []
    await flushPromises()
    expect(cards(wrapper)[0].props('peerName')).toBe('')
    expect(cards(wrapper)[0].find('[data-test="remote"]').attributes('aria-label')).toBe('Remote · peer-1')
  })

  it("shows skeletons, not the previous account's cards, after a re-login", async () => {
    const { router, wrapper } = await mountFeed()
    const stop = resetOnSessionChange()
    expect(cards(wrapper)).toHaveLength(2)
    const session = useSessionStore()
    await session.logout()
    let release
    server.use(...rhizome({
      'GET /api/fourthought/list': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ entries: [], next_cursor: null }))
      })
    }))
    await session.login('reader', 'fictional reader password')
    const again = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    wrapper.unmount()
    expect(again.findAllComponents(ThoughtCard)).toHaveLength(0)
    expect(again.find('[data-test="skeleton"]').exists()).toBe(true)
    release()
    await flushPromises()
    stop()
  })
})

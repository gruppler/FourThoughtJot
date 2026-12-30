import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, KeepAlive } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDialog, QPageSticky, QTooltip } from 'quasar'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import FeedPage from 'src/pages/FeedPage.vue'
import { resetOnSessionChange } from 'src/stores/reset-on-session.js'
import FeedFilters from 'src/components/FeedFilters.vue'
import ThoughtCard from 'src/components/ThoughtCard.vue'
import ComposeDialog from 'src/components/ComposeDialog.vue'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'
import { useSettingsStore } from 'src/stores/settings.js'
import * as places from 'src/utils/places.js'

installQuasarPlugin()

// Most tests here stake or vote directly; the confirmation has its own tests.
beforeEach(() => { useSettingsStore().confirmStakes = false })

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const Stub = { name: 'Stub', render: () => null }

async function mountFeed ({ settle = true, path = '/', stubs = {} } = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/', component: FeedPage },
    { path: '/compose', component: FeedPage },
    { path: '/t/:id', component: Stub }
  ])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router), stubs } })
  if (settle) await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const cards = (wrapper) => wrapper.findAllComponents(ThoughtCard)
const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

describe('FeedPage', () => {
  it('offers thoughts staked since the list loaded, and shows them on top when asked', async () => {
    const { wrapper } = await mountFeed()
    const first = cards(wrapper).length
    expect(find(wrapper, 'show-new').exists()).toBe(false)
    expect(find(wrapper, 'read-line').exists()).toBe(false)
    const top = rhizome.state.entries.reduce((x, y) => (x.id > y.id ? x : y))
    rhizome.state.entries.push({ ...top, id: top.id + 100, thought: 'Fresh from elsewhere.', reply_to: null })
    window.scrollTo = vi.fn()
    await useFeedStore().checkNew()
    await flushPromises()
    expect(find(wrapper, 'show-new').text()).toBe('1 new thought')
    expect(cards(wrapper)).toHaveLength(first)
    await find(wrapper, 'show-new').trigger('click')
    await flushPromises()
    expect(cards(wrapper)).toHaveLength(first + 1)
    expect(cards(wrapper)[0].props('entry').thought).toBe('Fresh from elsewhere.')
    // A line parts it from the thoughts there before.
    const line = find(wrapper, 'read-line')
    expect(line.attributes()).toMatchObject({ role: 'separator', 'aria-label': 'New thoughts above' })
    expect(line.element.previousElementSibling.dataset.entryId).toBe(String(top.id + 100))
    expect(line.element.nextElementSibling.dataset.entryId).toBe(String(cards(wrapper)[1].props('entry').id))
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    await vi.waitFor(() => expect(find(wrapper, 'show-new').exists()).toBe(false))
  })

  it('grows in the thoughts that arrive while it is open, and nothing a load brings', async () => {
    const animate = vi.fn(() => ({}))
    const real = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate
    try {
      // Vue Test Utils stubs transition groups unless told not to.
      const { wrapper } = await mountFeed({ stubs: { 'transition-group': false } })
      const grown = () => animate.mock.instances.map((el) => el.getAttribute('data-entry-id')).filter(Boolean)
      expect(grown()).toEqual([])
      const top = rhizome.state.entries.reduce((x, y) => (x.id > y.id ? x : y))
      rhizome.state.entries.push({ ...top, id: top.id + 100, thought: 'Fresh from elsewhere.', reply_to: null })
      window.scrollTo = vi.fn()
      await useFeedStore().checkNew()
      await flushPromises()
      await find(wrapper, 'show-new').trigger('click')
      await flushPromises()
      expect(grown()).toEqual([String(top.id + 100)])
      await find(wrapper, 'load-more').trigger('click')
      await flushPromises()
      expect(grown()).toEqual([String(top.id + 100)])
      // A thought put first in place, as after staking one.
      useFeedStore().upsert({ ...top, id: top.id + 200, thought: 'Just staked.', reply_to: null })
      await flushPromises()
      expect(grown()).toEqual([String(top.id + 100), String(top.id + 200)])
    } finally {
      HTMLElement.prototype.animate = real
    }
  })

  it('is a q-page that lists the root thoughts and loads the peers', async () => {
    const { wrapper } = await mountFeed()
    expect(wrapper.find('.q-page').exists()).toBe(true)
    // A gap stack: a gutter's negative margin would lose to the centring `margin: 0 auto`.
    expect(wrapper.find('.q-page').classes()).toContain('jot-stack')
    expect(wrapper.find('.q-page').attributes('class')).not.toMatch(/q-gutter/)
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

  it('puts filter changes in the URL, and the URL in the store', async () => {
    const { router, wrapper } = await mountFeed()
    wrapper.findComponent(FeedFilters).vm.$emit('change', { type: 'question' })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/?type=question')
    expect(useFeedStore().filters.type).toBe('question')
    expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([3])
  })

  it('hides the compose button while a reply or vote is open under a card', async () => {
    const { wrapper } = await mountFeed()
    const fab = () => wrapper.find('[data-test="compose"]').element.style.display
    expect(fab()).toBe('')
    cards(wrapper)[0].vm.$emit('vote', cards(wrapper)[0].props('entry'))
    await flushPromises()
    expect(fab()).toBe('none')
    expect(cards(wrapper).map((c) => c.props('active'))).toEqual(['vote', ...cards(wrapper).slice(1).map(() => null)])
    cards(wrapper)[0].vm.$emit('vote', cards(wrapper)[0].props('entry'))
    await flushPromises()
    expect(fab()).toBe('')
  })

  describe('timeline in the URL', () => {
    it('keeps the days in the URL, and a new source starts at its whole timeline', async () => {
      const { router, wrapper } = await mountFeed()
      wrapper.findComponent(FeedFilters).vm.$emit('change', { dateStart: '2026-12-02', dateEnd: '2026-12-03' })
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ from: '2026-12-02', to: '2026-12-03' })
      expect(cards(wrapper).every((c) => c.props('entry').timestamp.slice(0, 10) >= '2026-12-02')).toBe(true)
      wrapper.findComponent(FeedFilters).vm.$emit('change', { source: 'mine' })
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ source: 'mine' })
    })
  })

  describe('speaker filter in the URL', () => {
    it('shows a speaker\'s thoughts from a speaker name, and Back restores the feed before it', async () => {
      const { router, wrapper } = await mountFeed()
      wrapper.findComponent(FeedFilters).vm.$emit('change', { type: 'question' })
      await flushPromises()
      wrapper.findComponent(FeedFilters).vm.$emit('change', { type: '' })
      await flushPromises()
      const before = cards(wrapper).map((c) => c.props('entry').id)
      expect(before.length).toBeGreaterThan(1)
      const reader = cards(wrapper).find((c) => c.props('entry').speaker_id === 'spk-reader')
      await reader.find('[data-test="speaker"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ speaker: 'spk-reader', name: 'Reader' })
      expect(cards(wrapper).map((c) => c.props('entry').speaker_id)).toEqual(['spk-reader'])
      expect(find(wrapper, 'speaker-filter').text()).toContain('By Reader')
      expect(router.currentRoute.value.path).toBe('/')
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
      await flushPromises()
      expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual(before)
      expect(find(wrapper, 'speaker-filter').exists()).toBe(false)
    })

    it('opens filtered from a speaker URL, and the chip clears it in the same history entry', async () => {
      const { router, wrapper } = await mountFeed({ path: '/?speaker=spk-reader&name=Reader' })
      expect(useFeedStore().filters).toMatchObject({ speaker: 'spk-reader', speakerName: 'Reader', source: 'all' })
      expect(cards(wrapper).map((c) => c.props('entry').speaker_id)).toEqual(['spk-reader'])
      const push = vi.spyOn(router, 'push')
      wrapper.findComponent({ name: 'QChip' }).vm.$emit('remove')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/')
      expect(push).not.toHaveBeenCalled()
      expect(cards(wrapper).length).toBeGreaterThan(1)
    })

    it("shows a speaker's replies too, each with the thought it answers, which the feed alone leaves out", async () => {
      const all = await mountFeed()
      expect(cards(all.wrapper).map((c) => c.props('entry').id)).not.toContain(2)
      all.wrapper.unmount()
      const { router, wrapper } = await mountFeed({ path: '/?speaker=spk-alice&name=Alice' })
      const reply = cards(wrapper).find((c) => c.props('entry').id === 2)
      expect(reply).toBeTruthy()
      const parent = reply.find('[data-test="replying-to"]')
      await vi.waitFor(() => expect(parent.text()).toContain('The river is rising.'))
      // Only shown: the card itself opens the thread.
      expect(parent.find('[role="button"]').exists()).toBe(false)
      expect(cards(wrapper).find((c) => c.props('entry').id === 1).find('[data-test="replying-to"]').exists()).toBe(false)
      // The thought it answers opens its own thread; the rest of the card opens the reply's.
      await reply.find('[data-test="parent-open"] .thought-reference').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/1'))
      await router.push('/?speaker=spk-alice&name=Alice')
      await flushPromises()
      await cards(wrapper).find((c) => c.props('entry').id === 2).find('[data-test="thought"]').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
    })

    it("shows a speaker's vote as a vote on the thought, not as a reply repeating it", async () => {
      const voted = rhizome.state.entries[0]
      rhizome.state.entries.push({ ...voted, id: 50, speaker_id: 'spk-reader', username: 'Reader', reply_to: voted.id, assessment_of: voted.id, verity: 0.9, valence: 0.5, references: [], timestamp: '2026-12-17T12:00:00Z' })
      rhizome.state.votes.push({ id: voted.id, speaker_id: 'spk-reader', verity: 0.9, valence: 0.5 })
      const { router, wrapper } = await mountFeed({ path: '/?speaker=spk-reader&name=Reader' })
      const vote = cards(wrapper).find((c) => c.props('entry').id === 50)
      expect(vote).toBeTruthy()
      const on = vote.find('[data-test="voted-on"]')
      await vi.waitFor(() => expect(on.text()).toContain(voted.thought))
      expect(on.text()).toContain('Voted on')
      expect(vote.find('[data-test="replying-to"]').exists()).toBe(false)
      expect(vote.find('[data-test="thought"]').exists()).toBe(false)
      expect(vote.find('[data-test="reply"]').exists()).toBe(false)
      expect(vote.find('[data-test="vote"]').exists()).toBe(false)
      // Its meters show the vote, marked where the voted thought's original and average sit.
      const verity = vote.find('[data-test="verity"]')
      expect(verity.find('.score-meter__fill').attributes('style')).toContain('width: 90%')
      await vi.waitFor(() => expect(verity.find('[data-test="origin"]').attributes('style')).toContain(`left: ${voted.verity * 100}%`))
      await vi.waitFor(() => expect(verity.find('[data-test="mark"]').exists()).toBe(true))
      // The full comparison waits until the card is tapped, which opens no thread.
      expect(vote.find('[data-test="vote-comparison"]').exists()).toBe(false)
      const body = vote.find('[data-test="open"]')
      expect(body.attributes('aria-expanded')).toBe('false')
      await body.trigger('click')
      const compared = vote.find('[data-test="vote-comparison"]')
      expect(compared.find('[data-test="row-vote"]').text()).toContain("Reader's vote")
      expect(compared.find('[data-test="row-original"]').exists()).toBe(true)
      expect(body.attributes('aria-expanded')).toBe('true')
      expect(router.currentRoute.value.path).toBe('/')
      // The thought voted on shows no scores of its own, its time beside who staked it.
      expect(on.find('[data-test="reference-verity"]').exists()).toBe(false)
      expect(on.find('[data-test="reference-meta"]').exists()).toBe(false)
      expect(on.find('[data-test="reference-time"]').exists()).toBe(true)
      // Tapping the comparison closes it.
      await compared.trigger('click')
      await vi.waitFor(() => expect(body.attributes('aria-expanded')).toBe('false'))
      expect(router.currentRoute.value.path).toBe('/')
      // The thought voted on opens its own thread.
      await vote.find('[data-test="parent-open"] .thought-reference').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/t/${voted.id}`))
    })

    it('shows the words of a vote whose thought cannot be read', async () => {
      const voted = rhizome.state.entries[0]
      rhizome.state.entries.push({ ...voted, id: 51, speaker_id: 'spk-reader', username: 'Reader', reply_to: 9999, assessment_of: 9999, references: [], timestamp: '2026-12-17T12:00:00Z' })
      const { wrapper } = await mountFeed({ path: '/?speaker=spk-reader&name=Reader' })
      const vote = cards(wrapper).find((c) => c.props('entry').id === 51)
      await vi.waitFor(() => expect(vote.find('[data-test="thought"]').text()).toBe(voted.thought))
      expect(vote.find('[data-test="voted-on"]').text()).toContain('Voted on')
    })

    it('lets a search that fires late not cancel the way to a thread', async () => {
      const { router, wrapper } = await mountFeed()
      let release
      const gate = new Promise((resolve) => { release = resolve })
      // A thread page still loading, as its code does on first use.
      const stop = router.beforeResolve((to) => (to.path.startsWith('/t/') ? gate : true))
      const going = router.push('/t/3')
      await flushPromises()
      wrapper.findComponent(FeedFilters).vm.$emit('change', { q: 'late' })
      release()
      await going
      await flushPromises()
      stop()
      expect(router.currentRoute.value.path).toBe('/t/3')
    })

    it('replaces the history entry for every filter change, so Back leaves the feed', async () => {
      const { router, wrapper } = await mountFeed()
      const push = vi.spyOn(router, 'push')
      const replace = vi.spyOn(router, 'replace')
      wrapper.findComponent(FeedFilters).vm.$emit('change', { q: 'river' })
      await flushPromises()
      expect(replace).toHaveBeenCalledWith({ path: '/', query: { q: 'river' } })
      wrapper.findComponent(FeedFilters).vm.$emit('change', { type: 'question' })
      await flushPromises()
      expect(replace).toHaveBeenLastCalledWith({ path: '/', query: { q: 'river', type: 'question' } })
      expect(push).not.toHaveBeenCalled()
    })

    it('leaves the filters alone when opening a thread', async () => {
      const { router, wrapper } = await mountFeed({ path: '/?type=question' })
      cards(wrapper)[0].vm.$emit('open', cards(wrapper)[0].props('entry'))
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/t/3')
      expect(useFeedStore().filters.type).toBe('question')
    })
  })

  it("shows other nodes' thoughts among this one's, saying where each is from and which node is missing", async () => {
    rhizome.state.peers.push({ node_id: 'peer-2', name: 'Peer Two' })
    rhizome.state.peerEntries['peer-1'] = [{ stake_id: 's9', origin_node_id: 'peer-1', thought: 'From afar.', type: 'statement', timestamp: '2026-12-02T12:00:00', username: 'Far' }]
    server.use(http.get(`${NODE}/api/rhizome/v1/peers/peer-2/search`, () => HttpResponse.json({ error: 'down' }, { status: 502 })))
    const { wrapper, router } = await mountFeed()
    await vi.waitFor(() => expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([3, 's9', 1]))
    expect(cards(wrapper)[1].props('peerName')).toBe('Peer One')
    expect(find(wrapper, 'missing').text()).toBe('Not shown, as they could not be read: thoughts from Peer Two.')
    cards(wrapper)[1].vm.$emit('open', cards(wrapper)[1].props('entry'))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/s9?peer=peer-1')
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
    rhizome.state.peerEntries = {}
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

    it('expands a vote panel under the card without navigating, and folds it again', async () => {
      const { router, wrapper } = await mountFeed()
      const entry = cards(wrapper)[1].props('entry')
      cards(wrapper)[1].vm.$emit('vote', entry)
      await flushPromises()
      const items = wrapper.findAll('[data-test="feed-item"]')
      expect(items[1].find('[data-test="inline-vote"]').exists()).toBe(true)
      expect(items[0].find('[data-test="inline-vote"]').exists()).toBe(false)
      expect(router.currentRoute.value.fullPath).toBe('/')
      expect(useThreadStore().entryOf(entry.id)).toEqual(entry)
      cards(wrapper)[1].vm.$emit('vote', entry)
      await flushPromises()
      expect(wrapper.find('[data-test="inline-vote"]').exists()).toBe(false)
    })

    it('votes from the feed and shows the count on the card', async () => {
      const { wrapper } = await mountFeed()
      const entry = cards(wrapper)[1].props('entry')
      cards(wrapper)[1].vm.$emit('vote', entry)
      await flushPromises()
      await wrapper.find('[data-test="inline-vote"] [data-test="cast"]').trigger('click')
      await vi.waitFor(() => expect(cards(wrapper)[1].find('[data-test="votes"]').text()).toBe('1'))
      expect(rhizome.state.votes).toEqual([expect.objectContaining({ id: entry.id, speaker_id: 'spk-alice' })])
    })

    it('expands a reply composer under the card without navigating', async () => {
      const { router, wrapper } = await mountFeed()
      const composer = useComposerStore()
      const push = vi.spyOn(router, 'push')
      const entry = cards(wrapper)[1].props('entry')
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      const reply = wrapper.findAll('[data-test="feed-item"]')[1].find('[data-test="inline-reply"]')
      expect(reply.exists()).toBe(true)
      expect(reply.find('[data-test="reply-target"]').text()).toContain(entry.thought)
      expect(composer.draft.reply_to).toBe(entry.id)
      expect(wrapper.findComponent(ComposeDialog).findComponent(QDialog).props('modelValue')).toBe(false)
      expect(push).not.toHaveBeenCalled()
    })

    it('drops the reply target when the reply is folded without a stake', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      const entry = cards(wrapper)[1].props('entry')
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      expect(wrapper.find('[data-test="inline-reply"]').exists()).toBe(false)
      expect(composer.draft.reply_to).toBeNull()
    })

    it('composes a new thought from the dialog, folding an open reply', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      cards(wrapper)[1].vm.$emit('reply', cards(wrapper)[1].props('entry'))
      await flushPromises()
      await wrapper.find('[data-test="compose"]').trigger('click')
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="compose-dialog"]')).not.toBeNull())
      expect(wrapper.find('[data-test="inline-reply"]').exists()).toBe(false)
      expect(document.body.querySelector('[data-test="reply-target"]')).toBeNull()
      expect(composer.draft.reply_to).toBeNull()
    })

    it('keeps the reply open while its stake is in flight', async () => {
      const { wrapper } = await mountFeed()
      const composer = useComposerStore()
      const entry = cards(wrapper)[1].props('entry')
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      composer.staking = true
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      expect(composer.draft.reply_to).toBe(entry.id)
      expect(wrapper.find('[data-test="inline-reply"]').exists()).toBe(true)
    })

    it('counts a staked reply on its card and folds the composer', async () => {
      const { wrapper } = await mountFeed()
      const entry = cards(wrapper)[1].props('entry')
      const before = entry.reply_count ?? 0
      cards(wrapper)[1].vm.$emit('reply', entry)
      await flushPromises()
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 99, reply_to: entry.id })
      await flushPromises()
      expect(wrapper.find('[data-test="inline-reply"]').exists()).toBe(false)
      expect(cards(wrapper)[1].props('entry').reply_count).toBe(before + 1)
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

    it('opens the compose dialog as a history entry, keeping the feed\'s filters', async () => {
      const { router, wrapper } = await mountFeed({ path: '/?type=question' })
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/?type=question#compose')
      expect(wrapper.findComponent(ComposeDialog).props('modelValue')).toBe(true)
    })

    it('closes with Back', async () => {
      const { router, wrapper } = await mountFeed({ path: '/?type=question' })
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?type=question'))
      await flushPromises()
      expect(wrapper.findComponent(ComposeDialog).props('modelValue')).toBe(false)
    })

    it('closes by dropping #compose, keeping the filters', async () => {
      const { router, wrapper } = await mountFeed({ path: '/?type=question' })
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      wrapper.findComponent(ComposeDialog).vm.$emit('update:modelValue', false)
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?type=question'))
      expect(wrapper.findComponent(ComposeDialog).props('modelValue')).toBe(false)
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
    expect(cards(wrapper)[0].find('[data-test="remote"]').attributes('aria-label')).toBe('On peer-1, a connected node')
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

  it("opens a remote card's cited thought through its peer, and another node's id as it is", async () => {
    const { router, wrapper } = await mountFeed()
    await useFeedStore().setFilters({ source: { peer: 'peer-1' } })
    await flushPromises()
    cards(wrapper)[0].vm.$emit('open-reference', 'fourthought:stake:abc')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/t/fourthought%3Astake%3Aabc')
    expect(router.currentRoute.value.query).toEqual({ peer: 'peer-1' })
    await router.push('/?peer=peer-1')
    await flushPromises()
    cards(wrapper)[0].vm.$emit('open-reference', 'rhizome:thought:9')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/t/rhizome%3Athought%3A9')
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('folds a reply staked to a thought not in the list, changing no card', async () => {
    const { wrapper } = await mountFeed()
    const entry = cards(wrapper)[1].props('entry')
    cards(wrapper)[1].vm.$emit('reply', entry)
    await flushPromises()
    const before = cards(wrapper).map((c) => c.props('entry').reply_count)
    wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 99, reply_to: 12345 })
    await flushPromises()
    expect(wrapper.find('[data-test="inline-reply"]').exists()).toBe(false)
    expect(cards(wrapper).map((c) => c.props('entry').reply_count)).toEqual(before)
  })

  it('moves the latest reply time of a thought sorted by activity, counting from none', async () => {
    const { wrapper } = await mountFeed()
    const feed = useFeedStore()
    const entry = cards(wrapper)[1].props('entry')
    feed.upsert({ ...entry, reply_count: undefined, last_reply_at: '2026-12-01T00:00:00Z' })
    await flushPromises()
    cards(wrapper)[1].vm.$emit('reply', cards(wrapper)[1].props('entry'))
    await flushPromises()
    wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 99, reply_to: entry.id, timestamp: '2026-12-18T10:00:00Z' })
    await flushPromises()
    expect(feed.byId[entry.id]).toMatchObject({ reply_count: 1, last_reply_at: '2026-12-18T10:00:00Z', last_activity: '2026-12-18T10:00:00Z' })
  })

  it("keeps the days and the speaker when everyone's thoughts are chosen with days of their own", async () => {
    const { router, wrapper } = await mountFeed({ path: '/?speaker=spk-alice&name=Alice&from=2026-12-01' })
    wrapper.findComponent(FeedFilters).vm.$emit('change', { source: 'all', dateStart: '2026-12-02', dateEnd: '' })
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ speaker: 'spk-alice', name: 'Alice', from: '2026-12-02' })
  })

  it('leaves its filters alone when kept alive behind another page', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const router = memoryRouter([
      { path: '/', component: FeedPage },
      { path: '/t/:id', component: Stub }
    ])
    await router.push('/?type=question')
    const wrapper = mount({
      render: () => h(RouterView, null, { default: ({ Component }) => h(KeepAlive, null, [Component]) })
    }, { global: { plugins: plugins(router) } })
    await flushPromises()
    const setFilters = vi.spyOn(useFeedStore(), 'setFilters')
    const load = vi.spyOn(useFeedStore(), 'load')
    await router.push('/t/3?peer=peer-1')
    await flushPromises()
    expect(useFeedStore().filters.type).toBe('question')
    expect(setFilters).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reads the list again once the compose dialog has staked', async () => {
    const { wrapper } = await mountFeed()
    const load = vi.spyOn(useFeedStore(), 'load')
    wrapper.findComponent(ComposeDialog).vm.$emit('done')
    expect(load).toHaveBeenCalledTimes(1)
    await flushPromises()
  })

  it('says there is new activity when a waiting thought is already listed', async () => {
    const { wrapper } = await mountFeed()
    const feed = useFeedStore()
    feed.waiting = [{ ...feed.entries[1], last_activity: '2026-12-18T10:00:00Z' }]
    await flushPromises()
    expect(find(wrapper, 'show-new').text()).toBe('New activity')
  })

  it('says there may be more new thoughts than it counted', async () => {
    const { wrapper } = await mountFeed()
    const feed = useFeedStore()
    feed.waiting = [{ ...feed.entries[0], id: 501 }, { ...feed.entries[0], id: 502 }]
    feed.waitingMore = true
    await flushPromises()
    expect(find(wrapper, 'show-new').text()).toBe('2+ new thoughts')
  })

  it('downloads every thought these filters match as CSV', async () => {
    const blobs = []
    const saved = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
    URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:x' }
    URL.revokeObjectURL = () => {}
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const { wrapper } = await mountFeed()
      const collect = vi.spyOn(useFeedStore(), 'collect')
      await find(wrapper, 'export').trigger('click')
      await vi.waitFor(() => expect(blobs).toHaveLength(1))
      expect(collect).toHaveBeenCalledTimes(1)
      const lines = (await blobs[0].text()).trim().split('\r\n')
      expect(lines[0].startsWith('id,timestamp,thought,')).toBe(true)
      expect(lines.length).toBeGreaterThan(1)
    } finally {
      click.mockRestore()
      URL.createObjectURL = saved.create
      URL.revokeObjectURL = saved.revoke
    }
  })

  it('loads the next page as Load more comes near the view, unless the last page failed', async () => {
    const observers = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor (callback) { this.callback = callback; this.targets = []; observers.push(this) }
      observe (el) { this.targets.push(el) }
      disconnect () {}
    })
    try {
      const { wrapper } = await mountFeed()
      const feed = useFeedStore()
      const loadMore = vi.spyOn(feed, 'loadMore').mockResolvedValue()
      const more = observers.find((o) => o.targets.includes(find(wrapper, 'load-more').element.parentElement))
      more.callback([{ isIntersecting: false }])
      expect(loadMore).not.toHaveBeenCalled()
      more.callback([{ isIntersecting: true }])
      expect(loadMore).toHaveBeenCalledTimes(1)
      feed.error = new Error('node is down')
      more.callback([{ isIntersecting: true }])
      expect(loadMore).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps its place through a reload, and stops once left', async () => {
    const store = vi.spyOn(places, 'storePlace')
    const { wrapper } = await mountFeed()
    store.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    // Pages other tests left mounted save theirs too.
    const saves = store.mock.calls.length
    expect(store.mock.calls.at(-1)[0]).toBe('feed')
    wrapper.unmount()
    store.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(store).toHaveBeenCalledTimes(saves - 1)
  })
})

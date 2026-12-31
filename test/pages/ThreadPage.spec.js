import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView, createRouter, createWebHistory } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import ThreadPage from 'src/pages/ThreadPage.vue'
import { POLL_MS } from 'src/composables/feed-listener.js'
import ThoughtCard from 'src/components/ThoughtCard.vue'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'
import ExportButton from 'src/components/ExportButton.vue'
import VotePanel from 'src/components/VotePanel.vue'
import { useSettingsStore } from 'src/stores/settings.js'
import { iconPath } from '../helpers/icon.js'
import ICONS from 'src/icons.js'
import * as places from 'src/utils/places.js'

installQuasarPlugin()

// Most tests here stake or vote directly; the confirmation has its own tests.
beforeEach(() => { useSettingsStore().confirmStakes = false })

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const PEER = 'peer-1'
const REMOTE = 'fourthought:stake:peer.test:7'
const Home = { name: 'Home', render: () => null }

function addRemoteThread () {
  const base = { type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.5, valence: 0, references: [], speaker_id: 'spk-peer', username: 'Peer' }
  rhizome.state.entries.push(
    { ...base, id: REMOTE, thought: 'Remote root.', reply_to: null, timestamp: '2026-12-01T10:00:00Z', references: [1, 'fourthought:stake:peer.test:9'] },
    { ...base, id: 'fourthought:stake:peer.test:9', thought: 'Remote other.', reply_to: null, timestamp: '2026-12-01T11:00:00Z' }
  )
}

async function mountThread (path, { settle = true, stubs = {} } = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/', component: Home },
    { path: '/chat', component: Home },
    { path: '/t/:id', component: ThreadPage }
  ])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router), stubs } })
  if (settle) await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)
const cards = (wrapper) => wrapper.findAllComponents(ThoughtCard)
const card = (wrapper, id) => cards(wrapper).find((c) => String(c.props('entry').id) === String(id))

describe('ThreadPage', () => {
  it('shows the whole thread with the focus highlighted', async () => {
    const { wrapper } = await mountThread('/t/2')
    expect(wrapper.find('.q-page').exists()).toBe(true)
    expect(wrapper.find('.q-page').classes()).toContain('jot-stack')
    expect(wrapper.find('.q-page').attributes('class')).not.toMatch(/q-gutter/)
    expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([1, 2])
    expect(wrapper.find('.thread-tree__node--focus').text()).toContain('It rose a metre overnight.')
    expect(find(wrapper, 'skeleton').exists()).toBe(false)
    expect(wrapper.findComponent(VotePanel).exists()).toBe(false)
  })

  it('shows a reply that arrives while the thread is open, keeping what is shown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { wrapper } = await mountThread('/t/2')
      expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([1, 2])
      const shown = wrapper.find('.thread-tree__node--focus').element
      rhizome.state.entries.push({ ...rhizome.state.entries[1], id: 9, thought: 'It is still rising.', reply_to: 2 })
      await vi.advanceTimersByTimeAsync(POLL_MS)
      await flushPromises()
      expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([1, 2, 9])
      // Not reloaded: no skeletons, and the cards already shown stay in place.
      expect(find(wrapper, 'skeleton').exists()).toBe(false)
      expect(wrapper.find('.thread-tree__node--focus').element).toBe(shown)
    } finally {
      vi.useRealTimers()
    }
  })

  it('grows in a reply that arrives while it is open, and nothing the first load shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const animate = vi.fn(() => ({}))
    const real = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate
    try {
      // Vue Test Utils stubs transition groups unless told not to.
      await mountThread('/t/2', { stubs: { 'transition-group': false } })
      // The ids of the thoughts in each element that grew in.
      const grown = () => animate.mock.instances.map((el) => [el, ...el.querySelectorAll('[data-node-id]')].map((node) => node.getAttribute?.('data-node-id')).filter(Boolean))
      expect(grown()).toEqual([])
      rhizome.state.entries.push({ ...rhizome.state.entries[1], id: 9, thought: 'It is still rising.', reply_to: 2 })
      await vi.advanceTimersByTimeAsync(POLL_MS)
      await flushPromises()
      expect(grown()).toEqual([['9']])
    } finally {
      HTMLElement.prototype.animate = real
      vi.useRealTimers()
    }
  })

  it('grows in a reply made elsewhere, such as in chat, on coming back to the thread', async () => {
    const animate = vi.fn(() => ({}))
    const real = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate
    try {
      const { router } = await mountThread('/t/2', { stubs: { 'transition-group': false } })
      await router.push('/chat')
      await flushPromises()
      rhizome.state.entries.push({ ...rhizome.state.entries[1], id: 9, thought: 'Staked from chat.', reply_to: 2 })
      await router.push('/t/2')
      await flushPromises()
      const grown = animate.mock.instances.map((el) => [el, ...el.querySelectorAll('[data-node-id]')].map((node) => node.getAttribute?.('data-node-id')).filter(Boolean))
      expect(grown).toEqual([['9']])
    } finally {
      HTMLElement.prototype.animate = real
    }
  })

  it('lists the thoughts that refer to the one in focus, leaving out votes, and opens one', async () => {
    const base = rhizome.state.entries[0]
    rhizome.state.entries.push(
      { ...base, id: 20, thought: 'Citing the overnight rise.', reply_to: null, references: [2] },
      { ...base, id: 21, thought: 'Citing the overnight rise.', reply_to: 20, assessment_of: 20, references: [2] },
      { ...base, id: 22, thought: 'About something else.', reply_to: null, references: [1] }
    )
    const { router, wrapper } = await mountThread('/t/2')
    await vi.waitFor(() => expect(find(wrapper, 'cited-by').exists()).toBe(true))
    expect(find(wrapper, 'cited-by').text()).toContain('Referred to by')
    const strips = find(wrapper, 'cited-by').findAll('[data-test="reference"]')
    expect(strips.map((strip) => strip.text())).toEqual([expect.stringContaining('Citing the overnight rise.')])
    await find(wrapper, 'cited-by').find('[data-test="reference-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/t/20')
  })

  it("lists this node's thoughts that refer to a peer's thought", async () => {
    addRemoteThread()
    rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 30, thought: 'Here we cite the peer.', reply_to: null, references: [REMOTE] })
    const { router, wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
    await vi.waitFor(() => expect(find(wrapper, 'cited-by').exists()).toBe(true))
    expect(find(wrapper, 'cited-by').text()).toContain('Here we cite the peer.')
    await find(wrapper, 'cited-by').find('[data-test="reference-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/30')
  })

  it("lists a peer's thoughts that refer to this node's thought, and opens one in the peer's thread", async () => {
    const cited = 'fourthought:stake:node.test:2'
    const citing = { id: 'fourthought:stake:peer.test:55', stake_id: 'fourthought:stake:peer.test:55', type: 'statement', domain: 'cognicism', tier: 'local',
      thought: 'A peer answers the overnight rise.', reply_to: null, references: [cited], speaker_id: 'spk-peer', username: 'Peer Speaker', timestamp: '2026-12-09T12:00:00', verity: 0.5, valence: 0 }
    rhizome.state.peerEntries['peer-1'].push(citing)
    const { router, wrapper } = await mountThread('/t/2')
    await vi.waitFor(() => expect(find(wrapper, 'cited-by').text()).toContain('A peer answers the overnight rise.'))
    // The peer's other thought does not cite it.
    expect(find(wrapper, 'cited-by').text()).not.toContain('A peer observation.')
    await find(wrapper, 'cited-by').find('[data-test="reference-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/t/${encodeURIComponent(citing.stake_id)}`)
    expect(router.currentRoute.value.query).toEqual({ peer: 'peer-1' })
  })

  it('lists nothing from a peer that ignores what was asked', async () => {
    rhizome.state.oldPeers = ['peer-1']
    const search = vi.spyOn(useRhizome(), 'peerSearch')
    const { wrapper } = await mountThread('/t/2')
    await vi.waitFor(() => expect(search).toHaveBeenCalled())
    await flushPromises()
    expect(find(wrapper, 'cited-by').exists()).toBe(false)
  })

  it('lists a thought that refers to this one from a node that names no stakes', async () => {
    vi.spyOn(useRhizome(), 'list').mockResolvedValue({ entries: [{ ...rhizome.state.entries[0], id: 40, stake_id: undefined, thought: 'No stake id here.', references: [2] }] })
    const { wrapper } = await mountThread('/t/2')
    await vi.waitFor(() => expect(find(wrapper, 'cited-by').text()).toContain('No stake id here.'))
  })

  it('shows no list when nothing refers to the thought', async () => {
    const { wrapper } = await mountThread('/t/2')
    await flushPromises()
    expect(find(wrapper, 'cited-by').exists()).toBe(false)
  })

  it('keeps Back and the actions in a bar that casts a shadow once the thread scrolls under it', async () => {
    const { wrapper } = await mountThread('/t/2')
    const bar = find(wrapper, 'thread-bar')
    expect(bar.find('[data-test="back"]').exists()).toBe(true)
    expect(bar.find('[data-test="thread-actions"]').exists()).toBe(true)
    expect(bar.classes()).not.toContain('thread-page__bar--stuck')
    window.scrollY = 120
    window.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(bar.classes()).toContain('thread-page__bar--stuck')
    window.scrollY = 0
    window.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(bar.classes()).not.toContain('thread-page__bar--stuck')
    wrapper.unmount()
  })

  it('shows skeletons while loading', async () => {
    let release
    server.use(...rhizome({
      'GET /api/fourthought/thread': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ error: 'gone' }, { status: 404 }))
      })
    }))
    const { wrapper } = await mountThread('/t/1', { settle: false })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await flushPromises()
    expect(findAll(wrapper, 'skeleton').length).toBeGreaterThan(0)
    release()
    await vi.waitFor(() => expect(find(wrapper, 'skeleton').exists()).toBe(false))
  })

  it('says when the thought is not found', async () => {
    const { wrapper } = await mountThread('/t/404')
    expect(find(wrapper, 'not-found').text()).toBe('Thought not found')
    expect(find(wrapper, 'error').exists()).toBe(false)
    expect(cards(wrapper)).toHaveLength(0)
  })

  it('shows other errors with Retry', async () => {
    server.use(...rhizome({ 'GET /api/fourthought/thread': () => HttpResponse.json({ error: 'boom' }, { status: 500 }) }))
    const { wrapper } = await mountThread('/t/1')
    expect(find(wrapper, 'error').text()).toContain('Could not load the thread')
    expect(find(wrapper, 'error').text()).toContain('boom')
    server.resetHandlers()
    await find(wrapper, 'retry').trigger('click')
    await flushPromises()
    expect(find(wrapper, 'error').exists()).toBe(false)
    expect(cards(wrapper)).toHaveLength(2)
  })

  it('opens a peer thread with peer_id and names the peer', async () => {
    addRemoteThread()
    useFeedStore().peers = [{ node_id: PEER, name: 'Peer One' }]
    const open = vi.spyOn(useThreadStore(), 'open')
    const { wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
    expect(open).toHaveBeenCalledWith(REMOTE, PEER, { within: false })
    expect(card(wrapper, REMOTE).props('peerName')).toBe('Peer One')
  })

  it("holds the replies' places under a thought from the feed until its thread comes", async () => {
    useFeedStore().byId['1'] = { ...rhizome.state.entries[0], reply_count: 2 }
    let answer
    const real = useRhizome().thread
    vi.spyOn(useRhizome(), 'thread').mockImplementation((...args) => new Promise((resolve) => { answer = () => resolve(real(...args)) }))
    const { wrapper } = await mountThread('/t/1', { settle: false })
    await vi.waitFor(() => expect(answer).toBeDefined())
    await flushPromises()
    expect(cards(wrapper)).toHaveLength(1)
    expect(find(wrapper, 'replies-pending').findAllComponents({ name: 'ThoughtCardSkeleton' })).toHaveLength(2)
    answer()
    await vi.waitFor(() => expect(wrapper.find('[data-test="replies-pending"]').exists()).toBe(false))
    expect(cards(wrapper).length).toBeGreaterThan(1)
  })

  it('reads the peers to name the node of a thread opened by a link', async () => {
    addRemoteThread()
    const { wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
    await vi.waitFor(() => expect(card(wrapper, REMOTE).props('peerName')).toBe('Peer One'))
  })

  it('leaves the peer name empty for an unknown peer', async () => {
    addRemoteThread()
    rhizome.state.peers = []
    const { wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
    await flushPromises()
    expect(card(wrapper, REMOTE).props('peerName')).toBe('')
  })

  it('reloads when the id or peer changes', async () => {
    const { router, wrapper } = await mountThread('/t/1')
    const open = vi.spyOn(useThreadStore(), 'open')
    await router.push('/t/3')
    await flushPromises()
    expect(open).toHaveBeenLastCalledWith('3', null, { within: true })
    expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([3])
    await router.push('/t/3?vote=1')
    await flushPromises()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('holds no places for the replies of a thought from the feed that gives no count', async () => {
    useFeedStore().byId['1'] = { ...rhizome.state.entries[0], reply_count: undefined }
    let answer
    const real = useRhizome().thread
    vi.spyOn(useRhizome(), 'thread').mockImplementation((...args) => new Promise((resolve) => { answer = () => resolve(real(...args)) }))
    const { wrapper } = await mountThread('/t/1', { settle: false })
    await vi.waitFor(() => expect(answer).toBeDefined())
    await flushPromises()
    expect(cards(wrapper)).toHaveLength(1)
    expect(find(wrapper, 'replies-pending').exists()).toBe(false)
    answer()
    await vi.waitFor(() => expect(cards(wrapper).length).toBeGreaterThan(1))
  })

  it('opens no vote for a thread the page has already moved on from', async () => {
    let answer
    const real = useRhizome().thread
    vi.spyOn(useRhizome(), 'thread')
      .mockImplementationOnce((...args) => new Promise((resolve) => { answer = () => resolve(real(...args)) }))
      .mockImplementation((...args) => real(...args))
    const { router, wrapper } = await mountThread('/t/1?vote=1', { settle: false })
    await vi.waitFor(() => expect(answer).toBeDefined())
    await router.push('/t/3')
    await flushPromises()
    answer()
    await flushPromises()
    expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([3])
    expect(wrapper.findComponent(VotePanel).exists()).toBe(false)
  })

  it.each([
    ['scrolls the thought asked for into view when it opens below the fold', null],
    ['leaves a reader who has scrolled by then where they are', 'wheel']
  ])('%s', async (_what, input) => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const below = this.matches('[data-node-id]') ? 1500 : 0
      return { top: below, bottom: below + 100, left: 0, right: 0, width: 0, height: below ? 100 : 0 }
    })
    rhizome.signIn('alice')
    await useSessionStore().init()
    const thread = useThreadStore()
    const open = thread.open
    let finish
    vi.spyOn(thread, 'open').mockImplementation(async (...args) => {
      await open(...args)
      // The thoughts show before the rest of the thread is read.
      await new Promise((resolve) => { finish = resolve })
    })
    const router = memoryRouter([{ path: '/t/:id', component: ThreadPage }])
    await router.push('/t/2')
    // In the document, where the page looks for the thought.
    const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
    try {
      await vi.waitFor(() => expect(finish).toBeDefined())
      if (input) window.dispatchEvent(new Event(input))
      finish()
      if (input) {
        await flushPromises()
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        expect(scrollBy).not.toHaveBeenCalled()
      } else {
        await vi.waitFor(() => expect(scrollBy).toHaveBeenCalledWith({ top: expect.any(Number), behavior: 'smooth' }))
        expect(scrollBy.mock.calls[0][0].top).toBeGreaterThan(0)
      }
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('names its CSV after the thought shown when the root is not known, and plainly when neither is', async () => {
    const { wrapper } = await mountThread('/t/2')
    const thread = useThreadStore()
    thread.rootId = null
    await flushPromises()
    expect(wrapper.findComponent(ExportButton).props('name')).toBe('thread-2.csv')
    thread.focusId = null
    await flushPromises()
    expect(wrapper.findComponent(ExportButton).props('name')).toBe('thread.csv')
  })

  it('asks for no thread when the route leaves the page inside a shared layout', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const Layout = { name: 'Layout', render: () => h(RouterView) }
    const router = memoryRouter([{
      path: '/',
      component: Layout,
      children: [{ path: '', component: Home }, { path: 't/:id', component: ThreadPage }]
    }])
    await router.push('/t/1')
    mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await flushPromises()
    const open = vi.spyOn(useThreadStore(), 'open')
    const threads = []
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/api/fourthought/thread') threads.push(request.url)
    })
    await router.push('/')
    await flushPromises()
    expect(open).not.toHaveBeenCalled()
    expect(threads).toEqual([])
  })

  describe('Back', () => {
    it('goes back when there is history', async () => {
      rhizome.signIn('alice')
      await useSessionStore().init()
      const router = createRouter({ history: createWebHistory(), routes: [{ path: '/', component: Home }, { path: '/t/:id', component: ThreadPage }] })
      await router.push('/')
      await router.push('/t/1')
      const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
      await flushPromises()
      const back = vi.spyOn(router, 'back').mockImplementation(() => {})
      await find(wrapper, 'back').trigger('click')
      expect(back).toHaveBeenCalled()
      expect(router.currentRoute.value.fullPath).toBe('/t/1')
    })

    it('goes home without history', async () => {
      const { router, wrapper } = await mountThread('/t/1')
      await find(wrapper, 'back').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/')
    })
  })

  describe('vote', () => {
    it('opens the vote panel for the focus thought with ?vote=1', async () => {
      const { wrapper } = await mountThread('/t/2?vote=1')
      expect(wrapper.findComponent(VotePanel).props('entryId')).toBe(2)
    })

    it('toggles the vote panel for a node', async () => {
      const { wrapper } = await mountThread('/t/1')
      card(wrapper, 2).vm.$emit('vote', card(wrapper, 2).props('entry'))
      await flushPromises()
      expect(wrapper.findComponent(VotePanel).props('entryId')).toBe(2)
      expect(card(wrapper, 2).props('active')).toBe('vote')
      expect(card(wrapper, 1).props('active')).toBe(null)
      card(wrapper, 2).vm.$emit('vote', card(wrapper, 2).props('entry'))
      await flushPromises()
      expect(wrapper.findComponent(VotePanel).exists()).toBe(false)
      expect(card(wrapper, 2).props('active')).toBe(null)
    })
  })

  describe('reply', () => {
    it('opens one short composer under the node, replying to it', async () => {
      const { wrapper } = await mountThread('/t/1')
      card(wrapper, 1).vm.$emit('reply', card(wrapper, 1).props('entry'))
      await flushPromises()
      card(wrapper, 2).vm.$emit('reply', card(wrapper, 2).props('entry'))
      await flushPromises()
      const composers = wrapper.findAllComponents(ThoughtComposer)
      expect(composers).toHaveLength(1)
      expect(composers[0].props('inline')).toBe(true)
      expect(useComposerStore().draft).toMatchObject({ reply_to: 2, peer_id: null })
      const node = wrapper.findAll('[data-test="node"]').find((n) => n.text().includes('It rose a metre'))
      expect(node.findComponent(ThoughtComposer).exists()).toBe(true)
    })

    it('folds when Reply is pressed again, as in the feed, dropping the reply target', async () => {
      const { wrapper } = await mountThread('/t/1')
      const entry = card(wrapper, 1).props('entry')
      card(wrapper, 1).vm.$emit('reply', entry)
      await flushPromises()
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(true)
      card(wrapper, 1).vm.$emit('reply', entry)
      await flushPromises()
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
      expect(useComposerStore().draft.reply_to).toBeNull()
    })

    it('slides the reply and vote open with the shared inline actions', async () => {
      const { wrapper } = await mountThread('/t/1')
      const actions = wrapper.findAllComponents({ name: 'InlineActions' })
      expect(actions.length).toBeGreaterThan(0)
      expect(actions[0].findAllComponents({ name: 'QSlideTransition' })).toHaveLength(2)
    })

    it('closes when Reply is pressed again', async () => {
      const { wrapper } = await mountThread('/t/1')
      card(wrapper, 1).vm.$emit('reply', card(wrapper, 1).props('entry'))
      await flushPromises()
      card(wrapper, 1).vm.$emit('reply', card(wrapper, 1).props('entry'))
      await flushPromises()
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
    })

    it('posts with reply_to, shows it sending, then inserts it under its parent', async () => {
      useFeedStore().upsert({ id: 1, thought: 'The river is rising.', reply_count: 1 })
      useFeedStore().upsert({ id: 9, thought: 'Unrelated.' })
      let release
      server.use(...rhizome({
        'POST /api/fourthought/stake': async ({ request }) => {
          const data = await request.json()
          return new Promise((resolve) => {
            release = () => resolve(HttpResponse.json({ ...data, id: 50, timestamp: '2026-12-09T00:00:00Z', speaker_id: 'spk-alice' }))
          })
        }
      }))
      const { wrapper } = await mountThread('/t/1')
      card(wrapper, 2).vm.$emit('reply', card(wrapper, 2).props('entry'))
      await flushPromises()
      await useComposerStore().load()
      expect(useComposerStore().draft.reply_to).toBe(2)
      await wrapper.find('[data-test="reply-composer"] textarea').setValue('The water is falling now.')
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      expect(find(wrapper, 'sending-reply').text()).toContain('The water is falling now.')
      expect(find(wrapper, 'sending-reply').text()).toContain('Sending')
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(true)
      release()
      // The stake resets the draft in IndexedDB before reporting, which takes macrotasks.
      await vi.waitFor(() => expect(find(wrapper, 'sending-reply').exists()).toBe(false))
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
      expect(useThreadStore().nodes['50']).toMatchObject({ reply_to: 2, thought: 'The water is falling now.' })
      expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([1, 2, 50])
      expect(useFeedStore().byId[9]).toEqual({ id: 9, thought: 'Unrelated.' })
    })

    it('counts a reply to a feed entry', async () => {
      useFeedStore().upsert({ id: 1, thought: 'The river is rising.', reply_count: 1 })
      useFeedStore().upsert({ id: 3, thought: 'Will it flood the town?' })
      const { wrapper } = await mountThread('/t/1')
      wrapper.findComponent(ThreadPage).vm.reply(card(wrapper, 1).props('entry'))
      await flushPromises()
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 60, reply_to: 1, timestamp: 'z' })
      await flushPromises()
      expect(useFeedStore().byId[1].reply_count).toBe(2)
      wrapper.findComponent(ThreadPage).vm.reply(card(wrapper, 1).props('entry'))
      await flushPromises()
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 61, reply_to: 3, timestamp: 'z' })
      expect(useFeedStore().byId[3].reply_count).toBe(1)
    })

    it('shows a queued reply under its parent when offline', async () => {
      server.use(...rhizome({ 'POST /api/fourthought/stake': () => HttpResponse.error() }))
      const { wrapper } = await mountThread('/t/1')
      card(wrapper, 1).vm.$emit('reply', card(wrapper, 1).props('entry'))
      await flushPromises()
      await wrapper.find('[data-test="reply-composer"] textarea').setValue('Offline reply.')
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'queued-reply').exists()).toBe(true))
      const placeholder = find(wrapper, 'queued-reply')
      expect(placeholder.text()).toContain('Offline reply.')
      expect(placeholder.text()).toContain('Queued')
      expect(placeholder.text()).toContain('Saved to the outbox. It will be sent when you are back online.')
      const parent = wrapper.findAll('[data-test="node"]').find((n) => n.text().includes('The river is rising.') && n.attributes('data-depth') === '0')
      expect(parent.find('[data-test="queued-reply"]').exists()).toBe(true)
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
      expect(useThreadStore().nodes).not.toHaveProperty('4')
    })

    it('Review Focus 5: replies to a peer thought with its peer', async () => {
      addRemoteThread()
      const bodies = []
      server.events.on('request:start', async ({ request }) => {
        if (new URL(request.url).pathname === '/api/fourthought/stake') bodies.push(await request.clone().json())
      })
      const { wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
      card(wrapper, REMOTE).vm.$emit('reply', card(wrapper, REMOTE).props('entry'))
      await flushPromises()
      await useComposerStore().load()
      expect(useComposerStore().draft).toMatchObject({ reply_to: REMOTE, peer_id: PEER })
      await wrapper.find('[data-test="reply-composer"] textarea').setValue('A remote reply.')
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(bodies).toHaveLength(1))
      expect(bodies[0]).toMatchObject({ thought: 'A remote reply.', reply_to: REMOTE, peer_id: PEER })
      await flushPromises()
    })

    it('ignores Reply on another node while a stake runs', async () => {
      let release
      server.use(...rhizome({
        'POST /api/fourthought/stake': async ({ request }) => {
          const data = await request.json()
          return new Promise((resolve) => {
            release = () => resolve(HttpResponse.json({ ...data, id: 50, timestamp: '2026-12-09T00:00:00Z' }))
          })
        }
      }))
      const { wrapper } = await mountThread('/t/1')
      card(wrapper, 1).vm.$emit('reply', card(wrapper, 1).props('entry'))
      await flushPromises()
      await wrapper.find('[data-test="reply-composer"] textarea').setValue('Reply to the root.')
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      expect(card(wrapper, 2).props('replyDisabled')).toBe(true)
      const setReplyTarget = vi.spyOn(useComposerStore(), 'setReplyTarget')
      card(wrapper, 2).vm.$emit('reply', card(wrapper, 2).props('entry'))
      await flushPromises()
      expect(setReplyTarget).not.toHaveBeenCalled()
      const root = () => wrapper.findAll('[data-test="node"]').find((n) => n.attributes('data-depth') === '0')
      expect(root().findComponent(ThoughtComposer).exists()).toBe(true)
      release()
      await flushPromises()
      expect(useThreadStore().nodes['50']).toMatchObject({ reply_to: 1 })
      expect(cards(wrapper).map((c) => c.props('entry').id)).toEqual([1, 2, 50])
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
      expect(card(wrapper, 2).props('replyDisabled')).toBe(false)
    })

    it('clears the reply target when the page moves to another thread', async () => {
      const { router, wrapper } = await mountThread('/t/1')
      card(wrapper, 2).vm.$emit('reply', card(wrapper, 2).props('entry'))
      await flushPromises()
      await router.push('/t/3')
      await flushPromises()
      expect(useComposerStore().draft.reply_to).toBeNull()
      expect(useComposerStore().replyTarget).toBeNull()
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
    })

    it('clears the reply target when the page is left', async () => {
      const { router, wrapper } = await mountThread('/t/1')
      card(wrapper, 2).vm.$emit('reply', card(wrapper, 2).props('entry'))
      await flushPromises()
      await router.push('/')
      await flushPromises()
      expect(useComposerStore().replyTarget).toBeNull()
      expect(wrapper.findComponent(ThreadPage).exists()).toBe(false)
    })

    it('leaves the reply target alone when no reply was open', async () => {
      const { router } = await mountThread('/t/1')
      useComposerStore().setReplyTarget({ id: 3 })
      await router.push('/')
      await flushPromises()
      expect(useComposerStore().draft.reply_to).toBe(3)
    })
  })

  describe('references', () => {
    it('links available references and marks unavailable ones', async () => {
      rhizome.state.entries[1].references = [3, 404]
      const { router, wrapper } = await mountThread('/t/1')
      const refs = findAll(wrapper, 'reference')
      expect(refs.map((r) => r.text())).toEqual(['Will it flood the town?'])
      expect(find(wrapper, 'reference-unavailable').text()).toBe('Reference unavailable')
      await refs[0].trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/t/1')
      expect(refs[0].attributes('aria-expanded')).toBe('true')
      await refs[0].find('[data-test="reference-open"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/t/3')
    })

    it('does not list the thought a reply answers among what it cites', async () => {
      rhizome.state.entries[1].references = [1, 3]
      const { wrapper } = await mountThread('/t/1')
      expect(findAll(wrapper, 'reference').map((r) => r.text())).toEqual(['Will it flood the town?'])
      // Nor the reply among what refers to the thread's thought: it is shown already.
      expect(find(wrapper, 'cited-by').exists()).toBe(false)
    })

    it('holds a reference\'s place with a skeleton until it is read', async () => {
      rhizome.state.entries[1].references = [404]
      let release
      server.use(...rhizome({
        'GET /api/fourthought/reference': () => new Promise((resolve) => {
          release = () => resolve(HttpResponse.json({ error: 'Thought not found' }, { status: 404 }))
        })
      }))
      const { wrapper } = await mountThread('/t/1')
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      const pending = find(wrapper, 'reference')
      expect(pending.find('[data-test="reference-pending"]').exists()).toBe(true)
      // Not unfolded while it waits.
      await pending.trigger('click')
      expect(pending.attributes('aria-expanded')).toBe('false')
      release()
      await vi.waitFor(() => expect(find(wrapper, 'reference-unavailable').exists()).toBe(true))
      expect(find(wrapper, 'reference-pending').exists()).toBe(false)
    })

    it('keeps an unfolding reference\'s size while it is read', async () => {
      const { default: ThoughtReference } = await import('src/components/ThoughtReference.vue')
      let release
      server.use(...rhizome({
        'GET /api/fourthought/reference': () => new Promise((resolve) => {
          release = () => resolve(HttpResponse.json({ error: 'Thought not found' }, { status: 404 }))
        })
      }))
      rhizome.signIn('alice')
      await useSessionStore().init()
      const strip = mount(ThoughtReference, {
        props: { id: '7', preview: { type: 'prediction', thought: 'Rain by Friday.' } },
        global: { plugins: plugins(memoryRouter([{ path: '/', component: { render: () => null } }])) }
      })
      await strip.trigger('click')
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      expect(strip.find('[data-test="reference-loading"]').classes()).toContain('thought-reference__meta')
      expect(strip.find('.thought-reference__caption-skeleton').exists()).toBe(true)
      release()
      await vi.waitFor(() => expect(strip.find('[data-test="reference-loading"]').exists()).toBe(false))
      strip.unmount()
    })

    it('opens portable references through the peer, and local ones without it', async () => {
      addRemoteThread()
      const { router, wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
      const refs = findAll(wrapper, 'reference')
      expect(refs.map((r) => r.text())).toEqual(['The river is rising.', 'Remote other.'])
      await refs[1].find('[data-test="reference-open"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.params.id).toBe('fourthought:stake:peer.test:9')
      expect(router.currentRoute.value.query).toEqual({ peer: PEER })
      await router.push(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
      await flushPromises()
      await findAll(wrapper, 'reference')[0].find('[data-test="reference-open"]').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/t/1')
    })
  })
})

describe('ThreadPage discuss and feedback', () => {
  it('refers the chat to the whole thread, sending nothing, and opens it', async () => {
    rhizome.state.features = ['thread_references']
    const { router, wrapper } = await mountThread('/t/2')
    const button = find(wrapper, 'discuss')
    expect(iconPath(button.find('.q-icon'))).toBe(ICONS.chat)
    expect(button.attributes('aria-label')).toBe('Refer Iris to this thread')
    await button.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/chat'))
    const { useChatStore } = await import('src/stores/chat.js')
    const chat = useChatStore()
    expect(chat.attached).toEqual([expect.objectContaining({ id: '2', peer_id: null, thread: true })])
    expect(chat.running).toBe(false)
    expect(chat.messages).toEqual([])
  })

  it('floats the Iris button, putting it away while a reply is open', async () => {
    const { wrapper } = await mountThread('/t/2')
    const button = find(wrapper, 'discuss')
    expect(button.classes()).toContain('q-btn--fab')
    expect(find(wrapper, 'thread-actions').find('[data-test="discuss"]').exists()).toBe(false)
    await vi.waitFor(() => expect(card(wrapper, 2)).toBeTruthy())
    card(wrapper, 2).vm.$emit('reply', card(wrapper, 2).props('entry'))
    await flushPromises()
    expect(find(wrapper, 'discuss').attributes('style')).toContain('display: none')
  })

  it.each([
    ['agent access', { use_agents: false }],
    ['a model to run on', { use_local_models: false, use_paid_models: false, use_subscription_models: false }]
  ])('has no Discuss with Iris without %s', async (_, access) => {
    Object.assign(rhizome.state.accounts.find((a) => a.account.login_name === 'alice').access, access)
    const { wrapper } = await mountThread('/t/1')
    expect(find(wrapper, 'discuss').exists()).toBe(false)
  })

  it('says what was asked when opened from a feedback request', async () => {
    rhizome.state.feedback['spk-alice'] = {
      incoming: [{ id: 'n1', direction: 'in', status: 'unread', event: 'request', action: 'vote', target: { node_id: 'rhizome:home', thought: '1' } }],
      outgoing: []
    }
    const { wrapper } = await mountThread('/t/1?feedback=n1')
    await vi.waitFor(() => expect(find(wrapper, 'feedback-banner').text()).toBe("Feedback requested: a vote. Use the thought's Vote or Reply button below."))
    expect(find(wrapper, 'feedback-banner').classes()).toEqual(expect.arrayContaining(['bg-primary', 'text-on-primary']))
  })

  it('shows no banner for a reply notification or an unknown one', async () => {
    rhizome.state.feedback['spk-alice'] = {
      incoming: [{ id: 'n2', direction: 'in', status: 'unread', event: 'reply', action: 'either', target: { node_id: 'rhizome:home', thought: '1' } }],
      outgoing: []
    }
    for (const id of ['n2', 'missing']) {
      const { wrapper } = await mountThread(`/t/1?feedback=${id}`)
      await flushPromises()
      expect(find(wrapper, 'feedback-banner').exists()).toBe(false)
    }
  })

  it('names what Discuss does in a tooltip', async () => {
    const { wrapper } = await mountThread('/t/2')
    find(wrapper, 'discuss').findComponent(QTooltip).vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent)
      .toBe('Refer Iris to this thread: Adds it to the thoughts your next message refers to'))
    wrapper.unmount()
  })

  it("refers the chat to a peer's thought through its peer", async () => {
    addRemoteThread()
    const { router, wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
    await find(wrapper, 'discuss').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/chat'))
    const { useChatStore } = await import('src/stores/chat.js')
    expect(useChatStore().attached).toEqual([expect.objectContaining({ thought: 'Remote root.', peer_id: PEER })])
  })

  it("gives a thought known from the feed its thread's peer when referring the chat to it", async () => {
    addRemoteThread()
    const { router, wrapper } = await mountThread(`/t/${encodeURIComponent(REMOTE)}?peer=${PEER}`)
    const thread = useThreadStore()
    thread.remember({ id: 'fourthought:stake:peer.test:11', thought: 'Seen in the feed.' })
    thread.focusId = 'fourthought:stake:peer.test:11'
    await find(wrapper, 'discuss').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/chat'))
    const { useChatStore } = await import('src/stores/chat.js')
    expect(useChatStore().attached).toEqual([expect.objectContaining({ thought: 'Seen in the feed.', peer_id: PEER })])
  })

  it('refers the chat to nothing while no thought of the thread is in focus', async () => {
    const { router, wrapper } = await mountThread('/t/2')
    const { useChatStore } = await import('src/stores/chat.js')
    for (const focus of [null, 'not-in-this-thread']) {
      useThreadStore().focusId = focus
      await find(wrapper, 'discuss').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/t/2')
      expect(useChatStore().attached).toEqual([])
    }
  })

  it('says what was asked when the request has already been read', async () => {
    rhizome.state.feedback['spk-alice'] = {
      incoming: [{ id: 'n4', direction: 'in', status: 'read', event: 'request', action: 'vote', target: { node_id: 'rhizome:home', thought: '1' } }],
      outgoing: []
    }
    const { wrapper } = await mountThread('/t/1?feedback=n4')
    await vi.waitFor(() => expect(find(wrapper, 'feedback-banner').text()).toContain('Feedback requested: a vote.'))
  })

  it('follows a new feedback link on the same thread, ignoring the answer about the old one', async () => {
    rhizome.state.feedback['spk-alice'] = {
      incoming: [{ id: 'n2', direction: 'in', status: 'unread', event: 'reply', action: 'either', target: { node_id: 'rhizome:home', thought: '1' } }],
      outgoing: []
    }
    let answer
    const real = useRhizome().notification
    vi.spyOn(useRhizome(), 'notification').mockImplementationOnce(() => new Promise((resolve) => {
      answer = () => resolve({ id: 'n1', direction: 'in', status: 'unread', event: 'request', action: 'vote' })
    })).mockImplementation((...args) => real(...args))
    const { router, wrapper } = await mountThread('/t/1?feedback=n1')
    const open = vi.spyOn(useThreadStore(), 'open')
    await router.push('/t/1?feedback=n2')
    await flushPromises()
    expect(useRhizome().notification).toHaveBeenLastCalledWith('n2')
    answer()
    await flushPromises()
    expect(find(wrapper, 'feedback-banner').exists()).toBe(false)
    // The thread itself is not read again.
    expect(open).not.toHaveBeenCalled()
  })
})

describe('ThreadPage export', () => {
  it('downloads the whole thread as CSV, oldest first', async () => {
    const blobs = []
    const saved = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
    URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:x' }
    URL.revokeObjectURL = () => {}
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { click.names = [...(click.names ?? []), this.download] })
    try {
      const { wrapper } = await mountThread('/t/2')
      await find(wrapper, 'export').trigger('click')
      await vi.waitFor(() => expect(blobs).toHaveLength(1))
      const lines = (await blobs[0].text()).trim().split('\r\n')
      expect(lines[0].startsWith('id,timestamp,thought,')).toBe(true)
      expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual(['1', '2'])
      expect(click.names).toEqual(['thread-1.csv'])
    } finally {
      click.mockRestore()
      URL.createObjectURL = saved.create
      URL.revokeObjectURL = saved.revoke
    }
  })

  it('keeps its place through a reload, and stops once left', async () => {
    const store = vi.spyOn(places, 'storePlace')
    const { wrapper } = await mountThread('/t/2')
    store.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    // Pages other tests left mounted save theirs too.
    const saves = store.mock.calls.length
    expect(store.mock.calls.at(-1)[0]).toBe('thread')
    wrapper.unmount()
    store.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(store).toHaveBeenCalledTimes(saves - 1)
  })
})

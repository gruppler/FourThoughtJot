import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { getActivePinia } from 'pinia'
import { HttpResponse } from 'msw'
import { rhizome } from './msw/handlers.js'
import { NODE, server } from './msw/server.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from './helpers/app.js'
import { authGuard } from 'src/router/index.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useComposerStore } from 'src/stores/composer.js'
import { postFromAnotherTab } from './fakes/broadcast-channel.js'
import createStore from 'src/stores/index.js'
import App from 'src/App.vue'
import { offerUpdate } from 'src/services/app-update.js'
import { mdiPlus } from '@quasar/extras/mdi-v7'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const Home = { name: 'Home', render: () => h('p', { class: 'home' }, 'home') }
const Login = { name: 'Login', render: () => h('p', { class: 'login' }, 'login') }

async function mountApp () {
  rhizome.signIn('alice')
  const router = memoryRouter([
    { path: '/', component: Home, meta: { auth: true } },
    { path: '/login', component: Login }
  ])
  router.beforeEach(authGuard)
  const wrapper = mount(App, { global: { plugins: plugins(router) } })
  return { router, wrapper }
}

describe('App', () => {
  it('shows a spinner until the session is known, then the route', async () => {
    const { router, wrapper } = await mountApp()
    expect(wrapper.find('.q-spinner').exists()).toBe(true)
    expect(useSessionStore().status).toBe('unknown')
    await router.push('/')
    await flushPromises()
    expect(wrapper.find('.q-spinner').exists()).toBe(false)
    expect(wrapper.find('.home').exists()).toBe(true)
  })

  it('takes a new version found at start only when the stored setting allows it', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0)
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: new EventTarget() })
    try {
      await getKV().set(KEYS.settings, { autoUpdate: false })
      const postMessage = vi.fn()
      offerUpdate({ waiting: { postMessage } })
      await mountApp()
      const settings = useSettingsStore()
      await vi.waitFor(() => expect(settings.autoUpdate).toBe(false))
      await flushPromises()
      expect(postMessage).not.toHaveBeenCalled()
      await settings.setAutoUpdate(true)
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalled())
    } finally {
      delete navigator.serviceWorker
    }
  })

  it('goes to login when the session expires on an auth route', async () => {
    const { router, wrapper } = await mountApp()
    await router.push('/')
    await flushPromises()
    useSessionStore().expire()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(router.currentRoute.value.query).toEqual({ next: '/' })
    await flushPromises()
    expect(wrapper.find('.login').exists()).toBe(true)
  })

  it('resets the feed when the session ends, and stops on unmount', async () => {
    const { router, wrapper } = await mountApp()
    await router.push('/')
    await flushPromises()
    const feed = useFeedStore()
    const reset = vi.spyOn(feed, 'reset')
    useSessionStore().expire()
    expect(reset).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    useSessionStore().nodeUrl = 'https://other.test'
    expect(reset).toHaveBeenCalledTimes(1)
  })

  describe('a session changed in another tab', () => {
    async function aliceWorking () {
      const { router, wrapper } = await mountApp()
      await router.push('/')
      await flushPromises()
      const session = useSessionStore()
      await vi.waitFor(() => expect(session.status).toBe('authenticated'))
      const feed = useFeedStore()
      await feed.load()
      await useThreadStore().open('1')
      const composer = useComposerStore()
      await composer.load()
      composer.setReplyTarget({ id: 1, thought: 'Private parent.', username: 'Alice' })
      composer.update({ thought: 'Alice\'s reply.' })
      return { router, wrapper, session, feed, composer }
    }

    it('revalidates on a message from another tab and resets everything scoped to the old account', async () => {
      const { session, feed, composer } = await aliceWorking()
      const thread = useThreadStore()
      expect(feed.ids.length).toBeGreaterThan(0)
      rhizome.signIn('reader')
      postFromAnotherTab('jot-session', { type: 'session.changed' })
      await vi.waitFor(() => expect(session.displayName).toBe('Reader'))
      expect(feed.ids).toEqual([])
      expect(thread.nodes).toEqual({})
      expect(composer.draft.thought).toBe('')
      expect(composer.replyTarget).toBeNull()
    })

    it('revalidates when the page becomes visible, until unmounted', async () => {
      const { wrapper, session } = await aliceWorking()
      const revalidate = vi.spyOn(session, 'revalidate')
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      try {
        document.dispatchEvent(new Event('visibilitychange'))
        expect(revalidate).toHaveBeenCalledTimes(1)
        wrapper.unmount()
        document.dispatchEvent(new Event('visibilitychange'))
        expect(revalidate).toHaveBeenCalledTimes(1)
      } finally {
        delete document.visibilityState
      }
    })
  })

  it('swallows a rejected init', async () => {
    const init = vi.spyOn(useSessionStore(), 'init').mockRejectedValue(new Error('storage gone'))
    const router = memoryRouter([{ path: '/', component: Home }])
    mount(App, { global: { plugins: plugins(router) } })
    await flushPromises()
    expect(init).toHaveBeenCalledTimes(1)
  })

  it('applies the stored dark mode and follows changes', async () => {
    await getKV().set(KEYS.settings, { dark: true })
    const { router, wrapper } = await mountApp()
    const $q = wrapper.vm.$q
    await router.push('/')
    await vi.waitFor(() => expect(useSettingsStore().dark).toBe(true))
    await flushPromises()
    expect($q.dark.isActive).toBe(true)
    await useSettingsStore().setDark(false)
    await flushPromises()
    expect($q.dark.isActive).toBe(false)
    expect($q.dark.mode).toBe(false)
  })

  it('loads the settings without waiting for them to show the route', async () => {
    const load = vi.spyOn(useSettingsStore(), 'load').mockReturnValue(new Promise(() => {}))
    const { router, wrapper } = await mountApp()
    await router.push('/')
    await flushPromises()
    expect(load).toHaveBeenCalled()
    expect(wrapper.find('.home').exists()).toBe(true)
    expect(wrapper.vm.$q.dark.mode).toBe('auto')
  })

  it('reads the settings from storage once, though the draft loads them too', async () => {
    const kv = getKV()
    const get = vi.spyOn(kv, 'get')
    const { router } = await mountApp()
    await router.push('/')
    await flushPromises()
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith(KEYS.draft))
    expect(get.mock.calls.filter(([key]) => key === KEYS.settings)).toHaveLength(1)
  })

  describe('the type theme', () => {
    const primary = () => document.body.style.getPropertyValue('--q-primary')

    it('takes the stored draft\'s type at sign-in, before the composer opens', async () => {
      await getKV().set(KEYS.draft, { speakerId: 'spk-alice', nodeUrl: NODE, thought: 'Unsent.', type: 'question' })
      const { router } = await mountApp()
      await router.push('/')
      await vi.waitFor(() => expect(primary()).toBe('#7e57c2'))
      expect(useComposerStore().draft.type).toBe('question')
    })

    it('loads no draft while anonymous', async () => {
      const load = vi.spyOn(useComposerStore(), 'load')
      const router = memoryRouter([{ path: '/', component: Home }])
      mount(App, { global: { plugins: plugins(router) } })
      await router.push('/')
      await vi.waitFor(() => expect(useSessionStore().status).toBe('anonymous'))
      await flushPromises()
      expect(load).not.toHaveBeenCalled()
      expect(primary()).toBe('#9ccc65')
    })

    it('ignores a stored draft that belongs to someone else', async () => {
      await getKV().set(KEYS.draft, { speakerId: 'spk-reader', nodeUrl: NODE, thought: 'Theirs.', type: 'question' })
      const { router } = await mountApp()
      await router.push('/')
      await vi.waitFor(() => expect(useSessionStore().status).toBe('authenticated'))
      await flushPromises()
      expect(useComposerStore().draft.type).toBe('statement')
      expect(primary()).toBe('#9ccc65')
    })

    // One draft is stored at a time, with its owner: here it is the reader's,
    // so alice gets the defaults (statement) and the reader gets question.
    it('reloads the draft type on an in-place account switch, and only then', async () => {
      await getKV().set(KEYS.draft, { speakerId: 'spk-reader', nodeUrl: NODE, thought: 'Theirs.', type: 'question' })
      const composer = useComposerStore()
      const load = vi.spyOn(composer, 'load')
      const flush = vi.spyOn(useOutboxStore(), 'flush')
      const { router, wrapper } = await mountApp()
      await router.push('/')
      const session = useSessionStore()
      await vi.waitFor(() => expect(session.status).toBe('authenticated'))
      await flushPromises()
      expect(primary()).toBe('#9ccc65')
      expect(load).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1))

      // The same account revalidated: nothing that owns the draft changed.
      postFromAnotherTab('jot-session', { type: 'session.changed' })
      await vi.waitFor(() => expect(session.displayName).toBe('Alice'))
      await useSettingsStore().setDark(true)
      await flushPromises()
      expect(load).toHaveBeenCalledTimes(1)
      expect(flush).toHaveBeenCalledTimes(1)

      rhizome.signIn('reader')
      postFromAnotherTab('jot-session', { type: 'session.changed' })
      await vi.waitFor(() => expect(session.displayName).toBe('Reader'))
      expect(session.status).toBe('authenticated')
      await vi.waitFor(() => expect(primary()).toBe('#7e57c2'))
      expect(composer.draft.thought).toBe('Theirs.')
      expect(load).toHaveBeenCalledTimes(2)
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2))
      expect(wrapper.findComponent({ name: 'ThoughtComposer' }).exists()).toBe(false)
    })
  })

  describe('outbox', () => {
    const queued = (thought) => ({
      clientId: `c-${thought}`,
      kind: 'stake',
      payload: { thought, type: 'statement', domain: 'cognicism', verity: 0.5, valence: 0, tier: 'local', reply_to: null, references: [] },
      queuedAt: '2026-12-05T10:00:00.000Z',
      attempts: 0,
      lastError: null,
      state: 'queued',
      speakerId: 'spk-alice',
      nodeUrl: NODE
    })

    function countStakes () {
      const seen = []
      server.events.on('request:start', ({ request }) => {
        if (new URL(request.url).pathname === '/api/fourthought/stake') seen.push(request)
      })
      return seen
    }

    it('loads and flushes the stored outbox once the session is authenticated', async () => {
      await getKV().set(KEYS.outbox, [queued('Stored.')])
      const stakes = countStakes()
      await mountApp()
      await vi.waitFor(() => expect(rhizome.state.entries.at(-1).thought).toBe('Stored.'))
      await vi.waitFor(() => expect(useOutboxStore().items).toEqual([]))
      expect(stakes).toHaveLength(1)
      expect(rhizome.state.entries.at(-1).thought).toBe('Stored.')
    })

    it('flushes on the online event until unmounted', async () => {
      const { wrapper } = await mountApp()
      await vi.waitFor(() => expect(useSessionStore().status).toBe('authenticated'))
      await flushPromises()
      const outbox = useOutboxStore()
      const flush = vi.spyOn(outbox, 'flush')
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1))
      wrapper.unmount()
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(flush).toHaveBeenCalledTimes(1)
    })

    it('flushes once when online fires during the first flush', async () => {
      await getKV().set(KEYS.outbox, [queued('Once.')])
      let release
      server.use(...rhizome({
        'POST /api/fourthought/stake': async () => {
          await new Promise((resolve) => { release = resolve })
          rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 40, thought: 'Once.' })
          return HttpResponse.json(rhizome.state.entries.at(-1))
        }
      }))
      const stakes = countStakes()
      await mountApp()
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      release()
      await vi.waitFor(() => expect(useOutboxStore().items).toEqual([]))
      await flushPromises()
      expect(stakes).toHaveLength(1)
    })

    it('learns the session and flushes when coming online after an offline start', async () => {
      await getKV().set(KEYS.outbox, [queued('Reconnected.')])
      rhizome.signIn('alice')
      server.use(...rhizome({ 'GET /api/account': () => HttpResponse.error() }))
      const stakes = countStakes()
      const router = memoryRouter([{ path: '/', component: Home }])
      mount(App, { global: { plugins: plugins(router) } })
      const session = useSessionStore()
      await vi.waitFor(() => expect(session.status).toBe('anonymous'))
      await flushPromises()
      expect(stakes).toHaveLength(0)
      server.resetHandlers()
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(session.status).toBe('authenticated'))
      await vi.waitFor(() => expect(useOutboxStore().items).toEqual([]))
      expect(stakes).toHaveLength(1)
    })

    it('swallows a failed init on the online event', async () => {
      const router = memoryRouter([{ path: '/', component: Home }])
      mount(App, { global: { plugins: plugins(router) } })
      const session = useSessionStore()
      await vi.waitFor(() => expect(session.status).toBe('anonymous'))
      const init = vi.spyOn(session, 'init').mockRejectedValue(new Error('storage gone'))
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(init).toHaveBeenCalledTimes(1)
    })

    describe('service worker messages', () => {
      let container
      beforeEach(() => {
        container = new EventTarget()
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container })
      })
      afterEach(() => { delete navigator.serviceWorker })

      const message = (data) => container.dispatchEvent(new MessageEvent('message', { data }))

      it('flushes on an outbox.flush message while authenticated, until unmounted', async () => {
        const { wrapper } = await mountApp()
        await vi.waitFor(() => expect(useSessionStore().status).toBe('authenticated'))
        await flushPromises()
        const flush = vi.spyOn(useOutboxStore(), 'flush')
        message({ type: 'something.else' })
        message(null)
        await flushPromises()
        expect(flush).not.toHaveBeenCalled()
        message({ type: 'outbox.flush' })
        await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1))
        wrapper.unmount()
        message({ type: 'outbox.flush' })
        await flushPromises()
        expect(flush).toHaveBeenCalledTimes(1)
      })

      it('ignores an outbox.flush message while anonymous', async () => {
        const router = memoryRouter([{ path: '/', component: Home }])
        mount(App, { global: { plugins: plugins(router) } })
        const session = useSessionStore()
        await vi.waitFor(() => expect(session.status).toBe('anonymous'))
        await flushPromises()
        const flush = vi.spyOn(useOutboxStore(), 'flush')
        const init = vi.spyOn(session, 'init')
        message({ type: 'outbox.flush' })
        await flushPromises()
        expect(flush).not.toHaveBeenCalled()
        expect(init).not.toHaveBeenCalled()
      })
    })

    it('flushes after a later login, but not while anonymous', async () => {
      await getKV().set(KEYS.outbox, [queued('Later.')])
      const stakes = countStakes()
      const router = memoryRouter([{ path: '/', component: Home }])
      mount(App, { global: { plugins: plugins(router) } })
      const session = useSessionStore()
      await vi.waitFor(() => expect(session.status).toBe('anonymous'))
      await flushPromises()
      expect(stakes).toHaveLength(0)
      await session.login('alice', 'correct horse battery')
      await vi.waitFor(() => expect(rhizome.state.entries.at(-1).thought).toBe('Later.'))
      await vi.waitFor(() => expect(useOutboxStore().items).toEqual([]))
      expect(stakes).toHaveLength(1)
    })
  })

  it('maps icons', async () => {
    const { router, wrapper } = await mountApp()
    await router.isReady()
    const $q = wrapper.vm.$q
    expect($q.iconMapFn('add')).toEqual({ icon: mdiPlus })
    expect($q.iconMapFn('no-such-icon')).toBeUndefined()
  })
})

describe('stores/index', () => {
  it('creates a Pinia instance', () => {
    const pinia = createStore()
    expect(pinia).not.toBe(getActivePinia())
    expect(pinia.state.value).toEqual({})
  })
})

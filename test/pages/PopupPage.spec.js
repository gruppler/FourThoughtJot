import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtn, QTooltip } from 'quasar'
import { installWebExt } from '../fakes/webext.js'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { plugins, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { createRelay } from 'app/src-bex/relay.js'
import PopupPage from 'src/pages/PopupPage.vue'
import routes from 'src/router/routes.js'
import { authGuard } from 'src/router/index.js'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'
import ICONS from 'src/icons.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { mdiOpenInNew } from '@quasar/extras/mdi-v7'

installQuasarPlugin()

// Most tests here stake or vote directly; the confirmation has its own tests.
beforeEach(() => { useSettingsStore().confirmStakes = false })

let fake

beforeEach(() => {
  vi.stubEnv('MODE', 'bex')
  fake = installWebExt()
  const relay = createRelay(fake)
  fake.runtime.onMessage.addListener((message) => relay.handle(message))
  fake.state.storage[KEYS.nodeUrl] = NODE
  fake.state.permissions.origins.push(NODE + '/*')
})

afterEach(resetApp)
// A popup left mounted keeps its real 1.5 s close timer, which would close a later test's.
enableAutoUnmount(afterEach)

async function mountPopup ({ login = 'alice' } = {}) {
  if (login) rhizome.signIn(login)
  await useSessionStore().init()
  fake.runtime.sendMessage.mockClear()
  const wrapper = mount(PopupPage, { global: { plugins: plugins() } })
  await flushPromises()
  return wrapper
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const sentTypes = () => fake.runtime.sendMessage.mock.calls.map(([m]) => m.type)
const prefill = (value) => { fake.state.storage[KEYS.popupPrefill] = value }
const icon = (wrapper) => wrapper.findAllComponents(QBtn).find((b) => b.attributes('data-test') === 'page-link').props('icon')

/** The text of the tooltip inside `el`, once shown. */
async function tooltip (el) {
  el.findComponent(QTooltip).vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  return [...document.body.querySelectorAll('.q-tooltip')].at(-1).textContent
}

describe('PopupPage', () => {
  it('prefills from the saved context-menu selection and removes it', async () => {
    prefill({ text: '  Selected text.  ', url: 'https://example.com/a', title: 'Article' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.thought).toBe('Selected text.')
    expect(KEYS.popupPrefill in fake.state.storage).toBe(false)
    expect(sentTypes()).not.toContain('selection.get')
    expect(find(wrapper, 'context').exists()).toBe(false)
    expect(useComposerStore().draft.references).toEqual([])
  })

  it('otherwise asks the background for the selection', async () => {
    fake.state.scriptResult = 'Picked text.'
    const wrapper = await mountPopup()
    expect(sentTypes()).toContain('selection.get')
    expect(useComposerStore().draft.thought).toBe('Picked text.')
    expect(find(wrapper, 'page-link').exists()).toBe(true)
  })

  it('never overwrites an unsent draft', async () => {
    fake.state.storage[KEYS.draft] = { speakerId: 'spk-alice', nodeUrl: NODE, thought: 'Unsent.' }
    prefill({ text: 'New selection.', url: '', title: '' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.thought).toBe('Unsent.')
    expect(find(wrapper, 'page-link').exists()).toBe(false)
  })

  it('adds a thread on the home node as a reference with its preview, and no page link', async () => {
    prefill({ text: '', url: `${NODE}/t/1?x=y`, title: '' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.references.map((r) => r.id)).toEqual([1])
    await vi.waitFor(() => expect(find(wrapper, 'reference').text()).toContain('The river is rising.'))
    expect(find(wrapper, 'page-link').exists()).toBe(false)
    expect(find(wrapper, 'context').exists()).toBe(false)
  })

  it('stakes nothing about the page unless asked', async () => {
    prefill({ text: 'Rivers rise.', url: 'https://example.com/a', title: 'Article' })
    const wrapper = await mountPopup()
    const bodies = []
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST') bodies.push(await request.clone().json())
    })
    expect(wrapper.text()).not.toContain('Article')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(bodies).toHaveLength(1))
    expect(JSON.stringify(bodies[0])).not.toContain('example.com')
    expect(bodies[0].references).toEqual([])
  })

  it('appends the page link on its own line once, then disables the button', async () => {
    prefill({ text: 'Rivers rise.', url: 'https://example.com/a', title: 'Article' })
    const wrapper = await mountPopup()
    const button = find(wrapper, 'page-link')
    expect(button.text()).toContain('Add page link')
    expect(await tooltip(button)).toBe('https://example.com/a')
    expect(icon(wrapper)).toBe('link')
    await button.trigger('click')
    expect(useComposerStore().draft.thought).toBe('Rivers rise.\nhttps://example.com/a')
    expect(find(wrapper, 'page-link').attributes('disabled')).toBeDefined()
    expect(find(wrapper, 'page-link').text()).toContain('Page link added')
    expect(icon(wrapper)).toBe('check')
    await find(wrapper, 'page-link').trigger('click')
    expect(useComposerStore().draft.thought).toBe('Rivers rise.\nhttps://example.com/a')
    useComposerStore().update({ thought: 'Edited.' })
    await flushPromises()
    expect(find(wrapper, 'page-link').attributes('disabled')).toBeUndefined()
  })

  it('does not count a longer URL that starts with the page URL as the page link', async () => {
    prefill({ text: 'See https://example.com/a/b', url: 'https://example.com/a', title: '' })
    const wrapper = await mountPopup()
    expect(find(wrapper, 'page-link').attributes('disabled')).toBeUndefined()
    expect(find(wrapper, 'page-link').text()).toContain('Add page link')
  })

  it('disables the page link while staking', async () => {
    prefill({ text: 'Slow.', url: 'https://example.com/a', title: '' })
    const wrapper = await mountPopup()
    let release
    server.use(...rhizome({
      'POST /api/fourthought/stake': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ id: 99, thought: 'Slow.' }))
      })
    }))
    vi.spyOn(window, 'close').mockImplementation(() => {})
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(find(wrapper, 'page-link').attributes('disabled')).toBeDefined()
    await find(wrapper, 'page-link').trigger('click')
    expect(useComposerStore().draft.thought).toBe('Slow.')
    release()
    await vi.waitFor(() => expect(find(wrapper, 'success').exists()).toBe(true))
  })

  it('makes the page link the whole thought when the thought is empty', async () => {
    prefill({ text: '', url: 'http://example.com/b', title: '' })
    const wrapper = await mountPopup()
    await find(wrapper, 'page-link').trigger('click')
    expect(useComposerStore().draft.thought).toBe('http://example.com/b')
  })

  it.each(['chrome://extensions/', 'about:blank', 'file:///tmp/a.html', 'https://'])('offers no page link for %s', async (url) => {
    prefill({ text: 'Text.', url, title: 'Page' })
    const wrapper = await mountPopup()
    expect(find(wrapper, 'page-link').exists()).toBe(false)
  })

  // The home node is a Rhizome server, not a Jot host: the extension's own
  // app page is the Jot that is always there.
  it("opens the extension's own feed, composing, from an icon button", async () => {
    const wrapper = await mountPopup()
    const link = find(wrapper, 'open-jot')
    expect(link.attributes('href')).toBe('chrome-extension://fake-extension-id/www/index.html#/#compose')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener')
    expect(link.attributes('aria-label')).toBe('Open Jot')
    expect(link.classes()).toEqual(expect.arrayContaining(['q-btn--flat', 'q-btn--round']))
    expect(wrapper.findAllComponents(QBtn).find((b) => b.attributes('data-test') === 'open-jot').props('icon')).toBe('open_external')
    expect(ICONS.open_external).toBe(mdiOpenInNew)
    expect(await tooltip(link)).toBe('Open Jot')
  })

  describe('with a side panel', () => {
    function withPanel ({ fails = false } = {}) {
      fake.windows = { getCurrent: vi.fn(async () => ({ id: 3 })) }
      fake.sidePanel = {
        setOptions: vi.fn(async () => {}),
        open: vi.fn(async () => { if (fails) throw new Error('no gesture') })
      }
      vi.spyOn(window, 'close').mockImplementation(() => {})
    }

    it('opens Jot, composing, in the side panel and closes the popup', async () => {
      withPanel()
      const wrapper = await mountPopup()
      expect(fake.sidePanel.setOptions).toHaveBeenCalledWith({ path: 'www/index.html#/#compose', enabled: true })
      const link = find(wrapper, 'open-jot')
      expect(link.attributes('aria-label')).toBe('Open Jot in the side panel')
      await link.trigger('click')
      await flushPromises()
      expect(fake.sidePanel.open).toHaveBeenCalledWith({ windowId: 3 })
      expect(fake.tabs.create).not.toHaveBeenCalled()
      expect(window.close).toHaveBeenCalled()
    })

    it('opens a tab when the panel will not open', async () => {
      withPanel({ fails: true })
      const wrapper = await mountPopup()
      await find(wrapper, 'open-jot').trigger('click')
      await flushPromises()
      expect(fake.tabs.create).toHaveBeenCalledWith({ url: 'chrome-extension://fake-extension-id/www/index.html#/#compose' })
      expect(window.close).toHaveBeenCalled()
    })

    it('opens Options in the side panel for a logged-out user', async () => {
      withPanel()
      const wrapper = await mountPopup({ login: null })
      expect(fake.sidePanel.setOptions).toHaveBeenLastCalledWith({ path: 'www/index.html#/options', enabled: true })
      await find(wrapper, 'open-options').trigger('click')
      await flushPromises()
      expect(fake.sidePanel.open).toHaveBeenCalledWith({ windowId: 3 })
      expect(fake.runtime.openOptionsPage).not.toHaveBeenCalled()
      expect(window.close).toHaveBeenCalled()
    })

    it('opens Options the browser\'s way when the panel will not open', async () => {
      withPanel({ fails: true })
      const wrapper = await mountPopup({ login: null })
      await find(wrapper, 'open-options').trigger('click')
      await flushPromises()
      expect(fake.runtime.openOptionsPage).toHaveBeenCalledTimes(1)
    })

    it('opens Options the browser\'s way when the user chose tabs', async () => {
      withPanel()
      fake.state.storage[KEYS.settings] = { openIn: 'tab' }
      const wrapper = await mountPopup({ login: null })
      await find(wrapper, 'open-options').trigger('click')
      await flushPromises()
      expect(fake.sidePanel.open).not.toHaveBeenCalled()
      expect(fake.runtime.openOptionsPage).toHaveBeenCalledTimes(1)
    })

    it('follows the link to a tab when the user chose tabs in Options', async () => {
      withPanel()
      fake.state.storage[KEYS.settings] = { openIn: 'tab' }
      const wrapper = await mountPopup()
      const link = find(wrapper, 'open-jot')
      expect(link.attributes('aria-label')).toBe('Open Jot')
      await link.trigger('click')
      await flushPromises()
      expect(fake.sidePanel.open).not.toHaveBeenCalled()
    })
  })

  // The primary colour follows the selected type (useTypeTheme).
  it('colours the Open Jot icon in the primary ink', async () => {
    const wrapper = await mountPopup()
    const button = wrapper.findAllComponents(QBtn).find((b) => b.attributes('data-test') === 'open-jot')
    expect(button.props('color')).toBe('primary')
    expect(button.classes()).toContain('text-primary')
  })

  it('asks a logged-out user to log in from Options, through chrome in Chromium', async () => {
    delete globalThis.browser
    const wrapper = await mountPopup({ login: null })
    expect(find(wrapper, 'logged-out').text()).toContain('Log in from Options to stake.')
    expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
    expect(find(wrapper, 'open-options').classes()).toEqual(expect.arrayContaining(['bg-primary', 'text-on-primary']))
    await find(wrapper, 'open-options').trigger('click')
    expect(fake.runtime.openOptionsPage).toHaveBeenCalledTimes(1)
  })

  it('shows the Options message to an anonymous visitor through the real router', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.beforeEach(authGuard)
    await router.push('/popup')
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await vi.waitFor(() => expect(find(wrapper, 'logged-out').exists()).toBe(true))
    expect(router.currentRoute.value.fullPath).toBe('/popup')
  })

  it('puts the app icon before its title', async () => {
    const wrapper = await mountPopup()
    const icon = find(wrapper, 'app-icon')
    expect(icon.find('img').attributes('src')).toMatch(/app-icon/)
    expect(icon.element.nextElementSibling.textContent).toBe('FourThought Jot')
  })

  it('has no Open Jot link while logged out', async () => {
    const wrapper = await mountPopup({ login: null })
    expect(find(wrapper, 'open-jot').exists()).toBe(false)
  })

  it('shows success after staking, then closes after 1.5 s', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    const wrapper = await mountPopup()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 4 })
    await flushPromises()
    expect(find(wrapper, 'success').text()).toBe('Staked')
    await vi.advanceTimersByTimeAsync(1499)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('says the thought went to the outbox, then closes after 1.5 s', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    const wrapper = await mountPopup()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    wrapper.findComponent(ThoughtComposer).vm.$emit('queued')
    await flushPromises()
    expect(find(wrapper, 'success').text()).toBe('Saved to the outbox')
    expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1499)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('starts one close timer for a run that stakes several and queues some', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    const wrapper = await mountPopup()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const timer = vi.spyOn(globalThis, 'setTimeout')
    const composer = wrapper.findComponent(ThoughtComposer)
    composer.vm.$emit('staked', { id: 4 })
    composer.vm.$emit('staked', { id: 5 })
    composer.vm.$emit('queued')
    await flushPromises()
    expect(timer.mock.calls.filter(([, ms]) => ms === 1500)).toHaveLength(1)
    expect(find(wrapper, 'success').text()).toBe('Staked')
    await vi.advanceTimersByTimeAsync(3000)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('hides the composer during the success window, so a second Ctrl+Enter sends nothing', async () => {
    vi.spyOn(window, 'close').mockImplementation(() => {})
    prefill({ text: 'Once.', url: '', title: '' })
    const wrapper = await mountPopup()
    const posts = []
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') posts.push(request.url)
    })
    const input = find(wrapper, 'thought')
    await input.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await vi.waitFor(() => expect(find(wrapper, 'success').exists()).toBe(true))
    expect(posts).toHaveLength(1)
    expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
    expect(find(wrapper, 'thought').exists()).toBe(false)
    useComposerStore().update({ thought: 'Twice.' })
    await wrapper.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(posts).toHaveLength(1)
  })

  it('does not close once unmounted', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    const wrapper = await mountPopup()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 4 })
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(2000)
    expect(close).not.toHaveBeenCalled()
  })

  it('falls back to the selection when storage cannot be read', async () => {
    const kv = getKV()
    const original = kv.get.bind(kv)
    vi.spyOn(kv, 'get').mockImplementation((key) =>
      key === KEYS.popupPrefill ? Promise.reject(new Error('disk')) : original(key))
    fake.state.scriptResult = 'Picked text.'
    await mountPopup()
    expect(useComposerStore().draft.thought).toBe('Picked text.')
  })

  it('starts empty when the selection cannot be read', async () => {
    const send = fake.runtime.sendMessage.getMockImplementation()
    await useSessionStore().init()
    fake.runtime.sendMessage.mockImplementation((message) =>
      message.type === 'selection.get' ? Promise.reject(new Error('gone')) : send(message))
    const wrapper = await mountPopup({ login: null })
    expect(useComposerStore().draft.thought).toBe('')
    expect(find(wrapper, 'page-link').exists()).toBe(false)
  })

  it('ignores a prefill without text', async () => {
    prefill({ text: 5, url: 'https://example.com/a' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.thought).toBe('')
    expect(find(wrapper, 'page-link').exists()).toBe(true)
  })
})

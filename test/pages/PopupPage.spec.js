import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { installWebExt } from '../fakes/webext.js'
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

installQuasarPlugin()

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

describe('PopupPage', () => {
  it('prefills from the saved context-menu selection and removes it', async () => {
    prefill({ text: '  Selected text.  ', url: 'https://example.com/a', title: 'Article' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.thought).toBe('Selected text.')
    expect(KEYS.popupPrefill in fake.state.storage).toBe(false)
    expect(sentTypes()).not.toContain('selection.get')
    expect(find(wrapper, 'context').text()).toContain('Article')
    expect(useComposerStore().draft.references).toEqual([])
  })

  it('otherwise asks the background for the selection', async () => {
    fake.state.scriptResult = 'Picked text.'
    const wrapper = await mountPopup()
    expect(sentTypes()).toContain('selection.get')
    expect(useComposerStore().draft.thought).toBe('Picked text.')
    expect(find(wrapper, 'context').text()).toContain('Example')
  })

  it('never overwrites an unsent draft', async () => {
    fake.state.storage[KEYS.draft] = { speakerId: 'spk-alice', nodeUrl: NODE, thought: 'Unsent.' }
    prefill({ text: 'New selection.', url: '', title: '' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.thought).toBe('Unsent.')
    expect(find(wrapper, 'context').exists()).toBe(false)
  })

  it('adds a thread on the home node as a reference', async () => {
    prefill({ text: '', url: `${NODE}/t/1?x=y`, title: '' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.references.map((r) => r.id)).toEqual([1])
    expect(find(wrapper, 'context').text()).toContain(`${NODE}/t/1?x=y`)
  })

  it('shows the page as context that is never staked, and can dismiss it', async () => {
    prefill({ text: 'Rivers rise.', url: 'https://example.com/a', title: 'Article' })
    const wrapper = await mountPopup()
    const bodies = []
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST') bodies.push(await request.clone().json())
    })
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(bodies).toHaveLength(1))
    expect(JSON.stringify(bodies[0])).not.toContain('example.com')
    expect(bodies[0].references).toEqual([])
    await find(wrapper, 'context').find('.q-chip__icon--remove').trigger('click')
    expect(find(wrapper, 'context').exists()).toBe(false)
  })

  it('links to the composer on the home node', async () => {
    const wrapper = await mountPopup()
    const link = find(wrapper, 'open-jot')
    expect(link.attributes('href')).toBe(`${NODE}/compose`)
    expect(link.attributes('target')).toBe('_blank')
  })

  it('asks a logged-out user to log in from Options, through chrome in Chromium', async () => {
    delete globalThis.browser
    const wrapper = await mountPopup({ login: null })
    expect(find(wrapper, 'logged-out').text()).toContain('Log in from Options to stake.')
    expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false)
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

  it('has no Open Jot link without a home node', async () => {
    delete fake.state.storage[KEYS.nodeUrl]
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
    expect(find(wrapper, 'context').exists()).toBe(false)
  })

  it('ignores a prefill without text', async () => {
    prefill({ text: 5, url: 'https://example.com/a' })
    const wrapper = await mountPopup()
    expect(useComposerStore().draft.thought).toBe('')
    expect(find(wrapper, 'context').text()).toContain('https://example.com/a')
  })
})

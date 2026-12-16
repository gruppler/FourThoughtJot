import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminPage, { WARM_POLL_MS } from 'src/pages/AdminPage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const FEED = { listening: 3, accounts: 2, limit: 48, per_account: 4, peak: 5, refused: 0, threads: 64, reserved_threads: 16 }

async function mountAdmin (path = '/admin') {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin', component: AdminPage }])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)
const body = () => new DOMWrapper(document.body)

describe('AdminPage', () => {
  it('shows the node, and saves its name', async () => {
    const { wrapper } = await mountAdmin()
    const name = find(wrapper, 'admin-node-name')
    expect(name.element.value).toBe('Home')
    expect(find(wrapper, 'admin-iris-name').element.value).toBe('Iris')
    expect(find(wrapper, 'admin-address').text()).toContain('home.test:4445')
    expect(find(wrapper, 'admin-node-name-save').attributes('disabled')).toBeDefined()
    await name.setValue('Hearth')
    await find(wrapper, 'admin-node-name-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.name).toBe('Hearth'))
  })

  it('turns sharing off', async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-sharing').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.broadcasting).toBe(false))
    await vi.waitFor(() => expect(find(wrapper, 'admin-sharing').text()).toContain('Sharing off'))
  })

  it('lists nodes asking to connect, marks the linked one, and approves or rejects them', async () => {
    rhizome.state.pairRequests = [
      { node_id: 'rhizome:willow', name: 'Willow', address: 'https://willow.test:4445', fingerprint: 'abcd1234' },
      { node_id: 'rhizome:birch', name: 'Birch', address: 'https://birch.test:4445', fingerprint: 'efgh5678' }
    ]
    const { wrapper } = await mountAdmin('/admin?request=rhizome:birch')
    const requests = findAll(wrapper, 'admin-request')
    expect(requests.map((r) => r.text())).toEqual([
      expect.stringContaining('Willow'), expect.stringContaining('Birch')
    ])
    expect(requests[1].classes()).toContain('admin-page__highlight')
    await requests[0].find('[data-test="admin-request-approve"]').trigger('click')
    await vi.waitFor(() => expect(findAll(wrapper, 'admin-request')).toHaveLength(1))
    await find(wrapper, 'admin-request-reject').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'admin-requests-empty').exists()).toBe(true))
    expect(rhizome.state.pairDecisions).toEqual([
      { node_id: 'rhizome:willow', approved: true }, { node_id: 'rhizome:birch', approved: false }
    ])
    expect(findAll(wrapper, 'admin-peer').map((p) => p.text())).toEqual([
      expect.stringContaining('Peer One'), expect.stringContaining('Willow')
    ])
  })

  it('disconnects a node only once asked', async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-peer-disconnect').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="admin-disconnect-confirm"]').exists()).toBe(true))
    expect(body().find('[data-test="admin-disconnect-confirm"]').text()).toContain('Disconnect Peer One?')
    expect(rhizome.state.peers).toHaveLength(1)
    await body().find('[data-test="admin-disconnect-confirm-yes"]').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.peers).toEqual([]))
    await vi.waitFor(() => expect(find(wrapper, 'admin-peers-empty').exists()).toBe(true))
  })

  it('hides the live feed card on a node that does not report listeners', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-feed').exists()).toBe(false)
  })

  it('shows the live feed listeners, and keeps the limit within the server\'s threads', async () => {
    rhizome.state.nodeSettings.feed = { ...FEED }
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-feed-usage').text()).toBe('3 of 48 listening, by 2 accounts')
    expect(find(wrapper, 'admin-feed').text()).toContain('Peak 5 · 0 turned away since the server started · 64 server threads')
    expect(find(wrapper, 'admin-feed-warning').exists()).toBe(false)
    const limit = find(wrapper, 'admin-feed-limit')
    expect(limit.attributes('max')).toBe('48')
    await limit.setValue('30')
    await find(wrapper, 'admin-feed-limit-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.feed.limit).toBe(30))
    // The node refuses more than its threads allow, and the page shows its limit again.
    await limit.setValue('60')
    await find(wrapper, 'admin-feed-limit-save').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toContain('the limit can be at most 48'))
    expect(rhizome.state.nodeSettings.feed.limit).toBe(30)
  })

  it('warns once pages are turned away, or use nears the limit', async () => {
    rhizome.state.nodeSettings.feed = { ...FEED, peak: 40 }
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-feed-warning').text()).toBe('Use has come near the limit.')
    rhizome.state.nodeSettings.feed = { ...FEED, refused: 2 }
    await wrapper.unmount()
    const again = await mountAdmin()
    expect(find(again.wrapper, 'admin-feed-warning').text()).toContain('Pages have been turned away')
  })

  describe('keeping the model loaded', () => {
    const WARMTH = { choice: 'default', choices: ['default', '30m', '1h', '4h', 'always'], model: 'qwen-fictional:chat', loaded: false, expires_at: null }

    it('is absent where the node does not offer it', async () => {
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-warmth').exists()).toBe(false)
    })

    it('loads the model now, and keeps it loaded as chosen', async () => {
      rhizome.state.nodeSettings.model_warmth = { ...WARMTH }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-warmth').text()).toContain("Keep Iris's model loaded")
      expect(find(wrapper, 'admin-warmth-status').text()).toBe('Not loaded: the next answer waits for it to load')
      await find(wrapper, 'admin-warmth-load').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'admin-warmth-status').text()).toBe('Loaded, until Ollama restarts'))
      expect(rhizome.state.nodeSettings.model_warmth.choice).toBe('default')
      expect(find(wrapper, 'admin-warmth-load').exists()).toBe(false)
      wrapper.findComponent({ name: 'QSelect' }).vm.$emit('update:model-value', 'always')
      await vi.waitFor(() => expect(rhizome.state.nodeSettings.model_warmth.choice).toBe('always'))
    })

    it('spins while the node loads the model, checking until it is loaded', async () => {
      rhizome.state.nodeSettings.model_warmth = { ...WARMTH, loading: false }
      rhizome.state.warmChecks = 2
      const { wrapper } = await mountAdmin()
      const button = () => wrapper.findComponent('[data-test="admin-warmth-load"]')
      expect(button().props('loading')).toBe(false)
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        await find(wrapper, 'admin-warmth-load').trigger('click')
        await vi.waitFor(() => expect(find(wrapper, 'admin-warmth-status').text()).toBe('Loading qwen-fictional:chat…'))
        expect(button().props('loading')).toBe(true)
        await vi.advanceTimersByTimeAsync(WARM_POLL_MS)
        await flushPromises()
        // Still loading after one look.
        expect(button().props('loading')).toBe(true)
        await vi.advanceTimersByTimeAsync(WARM_POLL_MS)
        await vi.waitFor(() => expect(find(wrapper, 'admin-warmth-status').text()).toBe('Loaded, until Ollama restarts'))
        expect(find(wrapper, 'admin-warmth-load').exists()).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('spins on opening while a load is already under way', async () => {
      rhizome.state.nodeSettings.model_warmth = { ...WARMTH, loading: true }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-warmth-status').text()).toBe('Loading qwen-fictional:chat…')
      expect(wrapper.findComponent('[data-test="admin-warmth-load"]').props('loading')).toBe(true)
    })

    it('tells the time a loaded model goes, and when Ollama does not answer', async () => {
      const soon = new Date(Date.now() + 30 * 60 * 1000)
      rhizome.state.nodeSettings.model_warmth = { ...WARMTH, choice: '30m', loaded: true, expires_at: soon.toISOString() }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-warmth-status').text()).toBe(`Loaded until ${soon.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`)
      wrapper.unmount()
      rhizome.state.nodeSettings.model_warmth = { ...WARMTH, loaded: null }
      const again = await mountAdmin()
      expect(find(again.wrapper, 'admin-warmth-status').text()).toBe('Ollama is not answering')
    })

    it('explains itself outside Local Models mode', async () => {
      rhizome.state.nodeSettings.model_warmth = { ...WARMTH, model: null, loaded: null }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-warmth-none').text()).toContain('Only in Local Models mode')
      expect(find(wrapper, 'admin-warmth-choice').exists()).toBe(false)
    })
  })

  it('marks the notification it was opened from read', async () => {
    rhizome.state.feedback['spk-operator'] = {
      incoming: [{ id: 'n-1', direction: 'in', status: 'unread', event: 'connection', action: 'decide', note: '', created_at: 1, sender: { node_id: 'rhizome:willow', name: 'Willow' }, target: { node_id: 'rhizome:willow', thought: '' } }],
      outgoing: []
    }
    await mountAdmin('/admin?notification=n-1&request=rhizome:willow')
    await vi.waitFor(() => expect(rhizome.state.feedback['spk-operator'].incoming[0].status).toBe('read'))
  })

  it('says so when the node will not show its settings', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const router = memoryRouter([{ path: '/admin', component: AdminPage }])
    await router.push('/admin')
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await flushPromises()
    expect(find(wrapper, 'admin-error').text()).toBe('administrator access required')
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { http, HttpResponse } from 'msw'
import { rhizome } from '../../msw/handlers.js'
import { server } from '../../msw/server.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminIrisPage, { REFRESH_MS, WARM_POLL_MS } from 'src/pages/admin/AdminIrisPage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)


async function mountAdmin (path = '/admin/iris') {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/iris', component: AdminIrisPage }])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

describe('AdminIrisPage', () => {
  describe('goal and protocol', () => {
    const input = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

    it('shows what the node has, with Save waiting for a change', async () => {
      const { wrapper } = await mountAdmin()
      expect(input(wrapper, 'admin-goal').element.value).toBe('Help the town think clearly')
      expect(input(wrapper, 'admin-protocol').element.value).toBe('Ask before assuming.')
      expect(find(wrapper, 'admin-protocol-version').text()).toBe('Version 3')
      expect(find(wrapper, 'admin-goal-save').attributes('disabled')).toBeDefined()
      expect(find(wrapper, 'admin-protocol-save').attributes('disabled')).toBeDefined()
    })

    it('saves the goal', async () => {
      const { wrapper } = await mountAdmin()
      await input(wrapper, 'admin-goal').setValue('Keep the river in view')
      await find(wrapper, 'admin-goal-save').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.protocol.goal).toBe('Keep the river in view'))
      // A goal is not a new version of the protocol.
      expect(rhizome.state.protocol.protocol).toBe('Ask before assuming.')
      expect(rhizome.state.protocol.version).toBe(3)
      await vi.waitFor(() => expect(find(wrapper, 'admin-goal-save').attributes('disabled')).toBeDefined())
    })

    it('saves the protocol, and shows its new version', async () => {
      const { wrapper } = await mountAdmin()
      await input(wrapper, 'admin-protocol').setValue('Ask first. Then answer briefly.')
      await find(wrapper, 'admin-protocol-save').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'admin-protocol-version').text()).toBe('Version 4'))
      expect(rhizome.state.protocol.protocol).toBe('Ask first. Then answer briefly.')
      expect(rhizome.state.protocol.goal).toBe('Help the town think clearly')
      expect(find(wrapper, 'admin-protocol-save').attributes('disabled')).toBeDefined()
    })

    it('keeps an edit when the node changes it meanwhile, and follows an unedited field', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { wrapper } = await mountAdmin()
        await input(wrapper, 'admin-goal').setValue('My own goal')
        rhizome.state.protocol = { goal: 'Their goal', protocol: 'Their protocol', version: 5 }
        await vi.advanceTimersByTimeAsync(REFRESH_MS)
        await flushPromises()
        expect(input(wrapper, 'admin-goal').element.value).toBe('My own goal')
        expect(input(wrapper, 'admin-protocol').element.value).toBe('Their protocol')
        expect(find(wrapper, 'admin-protocol-version').text()).toBe('Version 5')
      } finally {
        vi.useRealTimers()
      }
    })

    it('keeps the card and an edit when a refresh fails once', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { wrapper } = await mountAdmin()
        await input(wrapper, 'admin-protocol').setValue('Half written')
        server.use(http.get('*/api/protocol', () => HttpResponse.json({ error: 'node restarting' }, { status: 500 }), { once: true }))
        await vi.advanceTimersByTimeAsync(REFRESH_MS)
        await flushPromises()
        expect(input(wrapper, 'admin-protocol').exists()).toBe(true)
        expect(input(wrapper, 'admin-protocol').element.value).toBe('Half written')
        expect(find(wrapper, 'admin-error').text()).toContain('node restarting')
        await vi.advanceTimersByTimeAsync(REFRESH_MS)
        await flushPromises()
        expect(input(wrapper, 'admin-protocol').element.value).toBe('Half written')
        // The next good read clears the error.
        expect(find(wrapper, 'admin-error').exists()).toBe(false)
        expect(wrapper.text()).not.toContain('node restarting')
      } finally {
        vi.useRealTimers()
      }
    })

    it('shows a refused save and keeps the edit', async () => {
      const { wrapper } = await mountAdmin()
      await input(wrapper, 'admin-protocol').setValue('Too long, says the node')
      server.use(http.post('*/api/protocol', () => HttpResponse.json({ error: 'protocol too long' }, { status: 400 }), { once: true }))
      await find(wrapper, 'admin-protocol-save').trigger('click')
      await vi.waitFor(() => expect(wrapper.text()).toContain('protocol too long'))
      expect(input(wrapper, 'admin-protocol').element.value).toBe('Too long, says the node')
      expect(rhizome.state.protocol.protocol).toBe('Ask before assuming.')
    })

    it('says why on a failed first read, rather than that there is nothing to set', async () => {
      server.use(http.get('*/api/protocol', () => HttpResponse.json({ error: 'node restarting' }, { status: 500 }), { once: true }))
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-error').text()).toContain('node restarting')
      expect(find(wrapper, 'admin-iris-none').exists()).toBe(false)
    })

    it('says so when the node offers neither the protocol nor model warmth', async () => {
      rhizome.state.protocol = null
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-iris-none').text()).toContain('This node has nothing to set for Iris')
      expect(find(wrapper, 'admin-protocol').exists()).toBe(false)
    })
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
})

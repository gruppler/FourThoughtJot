import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminIrisPage, { WARM_POLL_MS } from 'src/pages/admin/AdminIrisPage.vue'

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

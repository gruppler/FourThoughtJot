import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminNodePage from 'src/pages/admin/AdminNodePage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const FEED = { listening: 3, accounts: 2, limit: 48, per_account: 4, peak: 5, refused: 0, threads: 64, reserved_threads: 16 }

async function mountAdmin (path = '/admin/node') {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/node', component: AdminNodePage }])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

describe('AdminNodePage', () => {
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

  it('says so when the node will not show its settings', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const router = memoryRouter([{ path: '/admin/node', component: AdminNodePage }])
    await router.push('/admin/node')
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await flushPromises()
    expect(find(wrapper, 'admin-error').text()).toBe('administrator access required')
  })
})

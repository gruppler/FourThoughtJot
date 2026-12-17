import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { Screen } from 'quasar'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import routes from 'src/router/routes.js'
import { ADMIN_PAGES } from 'src/pages/admin/pages.js'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

// The app's own admin route, under a bare parent in place of the app layout.
const adminRoute = routes[0].children.find((r) => r.path === 'admin')
const Outlet = { render: () => h(RouterView) }

async function mountShell (path, { wide = true } = {}) {
  rhizome.signIn('ada')
  await useSessionStore().init()
  // Quasar measures the screen once, on its first install; set the width after that.
  mount(Outlet, { global: { plugins: plugins(memoryRouter([{ path: '/', component: Outlet }])) } }).unmount()
  Screen.gt.xs = wide
  const router = memoryRouter([{ path: '/', component: Outlet, children: [adminRoute] }])
  await router.push(path)
  const wrapper = mount(Outlet, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

describe('AdminShell', () => {
  it('opens Node on a desktop', async () => {
    const { router } = await mountShell('/admin')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/admin/node'))
  })

  it('lists the pages on a phone, and each opens with a way back', async () => {
    const { router, wrapper } = await mountShell('/admin', { wide: false })
    expect(router.currentRoute.value.path).toBe('/admin')
    const items = find(wrapper, 'admin-list').findAll('.q-item')
    expect(items.map((item) => item.attributes('href'))).toEqual(ADMIN_PAGES.map(({ name }) => `/admin/${name}`))
    expect(items.map((item) => item.text())).toEqual(ADMIN_PAGES.map(({ label }) => expect.stringContaining(label)))
    await items.find((item) => item.text().includes('People')).trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/admin/people'))
    await flushPromises()
    expect(find(wrapper, 'admin-list').exists()).toBe(false)
    expect(find(wrapper, 'admin-back').attributes('href')).toBe('/admin')
  })

  it('sends an old request link to Network', async () => {
    const { router } = await mountShell('/admin?request=rhizome:willow&notification=n')
    expect(router.currentRoute.value.path).toBe('/admin/network')
    expect(router.currentRoute.value.query).toEqual({ request: 'rhizome:willow', notification: 'n' })
  })

  it('marks the open page in the side list', async () => {
    const { wrapper } = await mountShell('/admin/network')
    const nav = find(wrapper, 'admin-nav')
    const current = nav.findAll('[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(current[0].text()).toContain('Network')
    expect(find(wrapper, 'admin-list').exists()).toBe(false)
  })

  it('marks the notification it was opened from read', async () => {
    rhizome.state.feedback['spk-operator'] = {
      incoming: [{ id: 'n-1', direction: 'in', status: 'unread', event: 'connection', action: 'decide', note: '', created_at: 1, sender: { node_id: 'rhizome:willow', name: 'Willow' }, target: { node_id: 'rhizome:willow', thought: '' } }],
      outgoing: []
    }
    await mountShell('/admin/network?notification=n-1&request=rhizome:willow')
    await vi.waitFor(() => expect(rhizome.state.feedback['spk-operator'].incoming[0].status).toBe('read'))
  })
})

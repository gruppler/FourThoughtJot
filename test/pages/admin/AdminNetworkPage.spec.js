import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useAdminStore } from 'src/stores/admin.js'
import AdminNetworkPage from 'src/pages/admin/AdminNetworkPage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)


async function mountAdmin (path = '/admin/network') {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/network', component: AdminNetworkPage }])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)
const body = () => new DOMWrapper(document.body)

describe('AdminNetworkPage', () => {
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
    const { wrapper } = await mountAdmin('/admin/network?request=rhizome:birch')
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

  it('keeps the Network badge in step with the requests it reads, and drops it after a decision', async () => {
    rhizome.state.pairRequests = [
      { node_id: 'rhizome:willow', name: 'Willow', address: 'https://willow.test:4445', fingerprint: 'abcd1234' },
      { node_id: 'rhizome:birch', name: 'Birch', address: 'https://birch.test:4445', fingerprint: 'efgh5678' }
    ]
    const { wrapper } = await mountAdmin()
    const admin = useAdminStore()
    expect(admin.requests).toBe(2)
    await find(wrapper, 'admin-request-approve').trigger('click')
    await vi.waitFor(() => expect(findAll(wrapper, 'admin-request')).toHaveLength(1))
    await vi.waitFor(() => expect(admin.requests).toBe(1))
    await find(wrapper, 'admin-request-reject').trigger('click')
    await vi.waitFor(() => expect(admin.requests).toBe(0))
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

  it('asks a node to connect, and lists it as waiting', async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-connect-address').setValue('https://oak.test:4445')
    await find(wrapper, 'admin-connect').trigger('click')
    await vi.waitFor(() => expect(findAll(wrapper, 'admin-outgoing')).toHaveLength(1))
    expect(rhizome.state.pairOutgoing.map((r) => r.address)).toEqual(['https://oak.test:4445'])
    const waiting = findAll(wrapper, 'admin-outgoing')[0].text()
    expect(waiting).toContain('Oak')
    expect(waiting).toContain('https://oak.test:4445')
    expect(find(wrapper, 'admin-status').text()).toMatch(/Request sent to Oak\. Fingerprint [0-9a-f]{16}/)
    expect(find(wrapper, 'admin-connect-address').element.value).toBe('')
  })

  it('says why a node could not be asked', async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-connect-address').setValue('bad.test')
    await find(wrapper, 'admin-connect').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toContain('could not reach that node'))
    expect(findAll(wrapper, 'admin-outgoing')).toHaveLength(0)
    expect(find(wrapper, 'admin-connect-address').element.value).toBe('bad.test')
  })

  it("opens a connected node's thoughts in the feed", async () => {
    const { wrapper } = await mountAdmin()
    const link = findAll(wrapper, 'admin-peer')[0].find('[data-test="admin-peer-thoughts"]')
    expect(link.attributes('href')).toBe('/?peer=peer-1')
  })
})

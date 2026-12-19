import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDialog } from 'quasar'
import { HttpResponse } from 'msw'
import { server } from '../../msw/server.js'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useAdminStore } from 'src/stores/admin.js'
import AdminNetworkPage, { REFRESH_MS } from 'src/pages/admin/AdminNetworkPage.vue'
import { useRhizome } from 'src/services/rhizome/index.js'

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
const status = (wrapper) => find(wrapper, 'admin-status').exists() ? find(wrapper, 'admin-status').text() : ''
const willow = { node_id: 'rhizome:willow', name: 'Willow', address: 'https://willow.test:4445', fingerprint: 'abcd1234' }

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

  it("says why this node's settings could not be read", async () => {
    server.use(...rhizome({ 'GET /api/rhizome/v1/peers': () => HttpResponse.json({ error: 'database is locked' }, { status: 500 }) }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe('database is locked')
    expect(find(wrapper, 'admin-peers').find('.q-skeleton').exists()).toBe(true)
  })

  it('says the settings could not be read when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'pairRequests').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe("This node's settings could not be read.")
  })

  it('shows empty lists when the node leaves them out', async () => {
    server.use(...rhizome({
      'GET /api/rhizome/v1/pair/requests': () => HttpResponse.json({}),
      'GET /api/rhizome/v1/peers': () => HttpResponse.json({})
    }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-requests-empty').exists()).toBe(true)
    expect(find(wrapper, 'admin-peers-empty').exists()).toBe(true)
    expect(findAll(wrapper, 'admin-outgoing')).toHaveLength(0)
    expect(useAdminStore().requests).toBe(0)
  })

  it('names a node that gives no name a Rhizome node, in each list and when disconnecting', async () => {
    rhizome.state.pairRequests = [{ ...willow, name: '' }]
    rhizome.state.pairOutgoing = [{ node_id: 'rhizome:oak', address: 'https://oak.test:4445', fingerprint: 'ff00' }]
    rhizome.state.peers = [{ node_id: 'peer-2', address: 'https://elm.test:4445' }]
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-request').text()).toContain('Rhizome node')
    expect(find(wrapper, 'admin-outgoing').text()).toContain('Rhizome node')
    expect(find(wrapper, 'admin-peer').text()).toContain('Rhizome node')
    await find(wrapper, 'admin-peer-disconnect').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="admin-disconnect-confirm"]').text()).toContain('Disconnect Rhizome node?'))
  })

  it('puts sharing back as the node kept it when it refuses the change', async () => {
    const { wrapper } = await mountAdmin()
    server.use(...rhizome({ 'POST /api/rhizome/v1/settings': () => HttpResponse.json({ error: 'read-only node' }, { status: 400 }) }))
    await find(wrapper, 'admin-sharing').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toBe('read-only node'))
    expect(find(wrapper, 'admin-sharing').text()).toContain('Sharing on')
    expect(rhizome.state.nodeSettings.broadcasting).toBe(true)
  })

  it('says a node is connected when the node answers an approval with nothing', async () => {
    rhizome.state.pairRequests = [willow]
    vi.spyOn(useRhizome(), 'decidePairRequest').mockResolvedValue(null)
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-request-approve').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toBe('Willow is connected'))
  })

  it("shows the node's reason when a decision fails, and keeps the request", async () => {
    rhizome.state.pairRequests = [willow]
    const { wrapper } = await mountAdmin()
    server.use(...rhizome({ 'POST /api/rhizome/v1/pair/requests/:node_id/:decision': () => HttpResponse.json({ error: 'request expired' }, { status: 400 }) }))
    await find(wrapper, 'admin-request-reject').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toBe('request expired'))
    expect(findAll(wrapper, 'admin-request')).toHaveLength(1)
  })

  it('asks no node from Enter on an empty address, nor twice while asking', async () => {
    let finish
    const connect = vi.spyOn(useRhizome(), 'connectPeer').mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const { wrapper } = await mountAdmin()
    const input = find(wrapper, 'admin-connect-address')
    await input.setValue('   ')
    await input.trigger('keyup', { key: 'Enter' })
    expect(connect).not.toHaveBeenCalled()
    await input.setValue('https://oak.test:4445')
    await input.trigger('keyup', { key: 'Enter' })
    await input.trigger('keyup', { key: 'Enter' })
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect).toHaveBeenCalledWith('https://oak.test:4445')
    // A node that names no request is named by the address it was asked at.
    finish({ fingerprint: 'ff00' })
    await vi.waitFor(() => expect(status(wrapper)).toBe('Request sent to https://oak.test:4445. Fingerprint ff00'))
  })

  it('keeps the disconnect dialog open when asked to show again, and closes it on Cancel', async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-peer-disconnect').trigger('click')
    const dialog = () => body().find('[data-test="admin-disconnect-confirm"]')
    await vi.waitFor(() => expect(dialog().exists()).toBe(true))
    wrapper.findComponent(QDialog).vm.show()
    await flushPromises()
    expect(dialog().exists()).toBe(true)
    await dialog().findAll('button').find((b) => b.text() === 'Cancel').trigger('click')
    await vi.waitFor(() => expect(dialog().exists()).toBe(false))
    expect(rhizome.state.peers).toHaveLength(1)
  })

  it('reads again every few seconds while visible and nothing is under way', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const reads = vi.spyOn(useRhizome(), 'peers')
    const { wrapper } = await mountAdmin()
    expect(reads).toHaveBeenCalledTimes(1)
    rhizome.state.pairRequests = [willow]
    vi.advanceTimersByTime(REFRESH_MS)
    await vi.waitFor(() => expect(findAll(wrapper, 'admin-request')).toHaveLength(1))
    expect(reads).toHaveBeenCalledTimes(2)
    // Not while the page is hidden.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    vi.advanceTimersByTime(REFRESH_MS)
    delete document.visibilityState
    expect(reads).toHaveBeenCalledTimes(2)
    // Nor while a request is being decided.
    let finish
    vi.spyOn(useRhizome(), 'decidePairRequest').mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    await find(wrapper, 'admin-request-approve').trigger('click')
    vi.advanceTimersByTime(REFRESH_MS)
    expect(reads).toHaveBeenCalledTimes(2)
    finish({ approved: true })
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(3))
  })
})

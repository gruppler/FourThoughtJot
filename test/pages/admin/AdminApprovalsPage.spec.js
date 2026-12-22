import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { rhizome } from '../../msw/handlers.js'
import { server } from '../../msw/server.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useAdminStore } from 'src/stores/admin.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import AdminApprovalsPage from 'src/pages/admin/AdminApprovalsPage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

async function mountAdmin () {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/approvals', component: AdminApprovalsPage }])
  await router.push('/admin/approvals')
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)
const queue = () => rhizome.state.exchanges
const exchange = (id) => queue().exchanges.find((e) => e.id === id)

// Shaped as Rhizome's `view_exchange` and `source_tracking_requests` answer them.
const grace = { node_id: 'peer-1', source_id: 'fourthought:speaker:grace', name: 'Grace' }
function held (id, fields = {}) {
  return {
    id,
    direction: 'incoming',
    peer_id: 'peer-1',
    status: 'held',
    approved: false,
    peer_approved: false,
    created_at: 1700000000,
    sources: [],
    action: 'reply',
    actor: { source_id: grace.source_id, name: 'Grace' },
    draft: null,
    record_count: 1,
    result: null,
    ...fields
  }
}
const claim = (id = 'x-claim') => held(id, {
  action: 'claim',
  sources: [{ key: 'k1', ...grace, local_speaker_id: null }]
})
const pending = (reason_code) => ({ canonical_transport: { status: 'pending', reason_code, sources: [] } })

describe('AdminApprovalsPage', () => {
  it('approves a speaker to keep', async () => {
    queue().exchanges = [held('x-reply', { draft: { thought: 'It will rain.' }, sources: [{ key: 'k2', ...grace, local_speaker_id: null }] })]
    queue().source_requests = [{ key: 'k2', source: grace }]
    const { wrapper } = await mountAdmin()
    const item = find(wrapper, 'approvals-request')
    expect(item.text()).toContain('Grace · Peer One')
    expect(item.text()).toContain("Approve retaining this speaker's contributions locally. This does not create a login.")
    await item.find('[data-test="approvals-approve"]').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'approvals-request').exists()).toBe(false))
    expect(rhizome.state.recognitionDecisions).toEqual([{ key: 'k2', approve: true }])
    expect(queue().source_requests).toEqual([])
    expect(exchange('x-reply').status).toBe('accepted')
    expect(find(wrapper, 'approvals-empty').exists()).toBe(true)
  })

  it('approves a claim as one of this node\'s speakers', async () => {
    queue().exchanges = [claim()]
    const { wrapper } = await mountAdmin()
    const item = find(wrapper, 'approvals-decide')
    expect(item.text()).toContain('Historical claim · Peer One')
    expect(item.text()).toContain('Grace is claiming past stakes.')
    expect(item.text()).toContain('Confirm who these speakers represent locally. This does not create a login.')
    const select = item.findComponent({ name: 'QSelect' })
    expect(select.props('options').map((o) => o.label)).toEqual(['New source', 'Alice', 'Ada', 'Reader'])
    expect(item.text()).toContain('Grace · Peer One')
    select.vm.$emit('update:modelValue', 'spk-operator')
    await flushPromises()
    await item.find('[data-test="approvals-approve"]').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.recognitionDecisions).toEqual([{ id: 'x-claim', approve: true, sources: { k1: 'spk-operator' } }]))
    expect(exchange('x-claim').approved).toBe(true)
    // Approved here, it waits on the other node.
    await vi.waitFor(() => expect(find(wrapper, 'approvals-decide').exists()).toBe(false))
    expect(find(wrapper, 'approvals-waiting').text()).toContain('Approved on this node. Still awaiting approval on the other node.')
  })

  it('declines a held reply', async () => {
    queue().exchanges = [held('x-reply', { draft: { thought: 'It will rain.' }, sources: [{ key: 'k2', ...grace, local_speaker_id: null }] })]
    queue().source_requests = [{ key: 'k2', source: grace }]
    const { wrapper } = await mountAdmin()
    const admin = useAdminStore()
    await admin.refresh()
    expect(admin.approvals).toBe(1)
    await find(wrapper, 'approvals-request').find('[data-test="approvals-decline"]').trigger('click')
    await vi.waitFor(() => expect(exchange('x-reply').status).toBe('rejected'))
    expect(rhizome.state.recognitionDecisions).toEqual([{ key: 'k2', approve: false }])
    await vi.waitFor(() => expect(find(wrapper, 'approvals-request').exists()).toBe(false))
    // The badge counts again.
    await vi.waitFor(() => expect(admin.approvals).toBe(0))
  })

  it('explains an identity still being verified', async () => {
    queue().exchanges = [
      held('x-origin', { result: pending('origin-trust-required') }),
      held('x-upgrade', { action: 'vote', result: pending('speaker-upgrade-required') }),
      held('x-speaker', { result: { canonical_transport: { status: 'pending', reason_code: 'other', sources: [{ reason_code: 'speaker-approval-required' }] } } }),
      held('x-verify', { result: pending('identity-unverified') })
    ]
    const { wrapper } = await mountAdmin()
    const items = findAll(wrapper, 'approvals-decide')
    expect(items.map((i) => i.attributes('data-id'))).toEqual(['x-origin', 'x-upgrade', 'x-speaker', 'x-verify'])
    expect(items[0].text()).toContain('Waiting for verification of the originating node. Your submission is saved.')
    expect(items[1].text()).toContain('Vote · Peer One')
    expect(items[1].text()).toContain('Waiting for the speaker identity upgrade. The existing local representation will be preserved; your submission is saved.')
    expect(items[2].text()).toContain("Waiting for administrator approval of the verified speaker's local representation. Your submission is saved.")
    expect(items[3].text()).toContain('Waiting for speaker identity verification. Your submission is saved.')
    // Nothing to decide yet.
    expect(items.every((i) => !i.find('[data-test="approvals-approve"]').exists())).toBe(true)
  })

  it('lists what waits on the other node, without actions', async () => {
    queue().exchanges = [
      held('x-one', { approved: true, draft: { thought: 'It will rain.' } }),
      held('x-both', { approved: true, peer_approved: true, action: 'vote' })
    ]
    const { wrapper } = await mountAdmin()
    const items = findAll(wrapper, 'approvals-waiting')
    expect(items).toHaveLength(2)
    expect(items[0].text()).toContain('Reply · Peer One')
    expect(items[0].text()).toContain('It will rain.')
    expect(items[0].text()).toContain('Approved on this node. Still awaiting approval on the other node.')
    expect(items[1].text()).toContain('Approved on both nodes. Waiting for the exchange to finish.')
    expect(wrapper.find('[data-test="approvals-approve"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="approvals-decline"]').exists()).toBe(false)
    expect(find(wrapper, 'approvals-empty').exists()).toBe(false)
  })

  it('retries a reference that failed to save', async () => {
    queue().reference_retention = [
      { id: 'job-1', record_id: 7, status: 'denied', reference_count: 2 },
      { id: 'job-2', record_id: 8, status: 'retained', reference_count: 1 }
    ]
    const { wrapper } = await mountAdmin()
    const items = findAll(wrapper, 'approvals-retention')
    expect(items).toHaveLength(1)
    expect(items[0].text()).toContain('Referenced thoughts were not copied: access was denied.')
    await items[0].find('[data-test="approvals-retry"]').trigger('click')
    await vi.waitFor(() => expect(queue().reference_retention[0].status).toBe('pending'))
    await vi.waitFor(() => expect(find(wrapper, 'approvals-retention').exists()).toBe(false))
    expect(find(wrapper, 'approvals-empty').exists()).toBe(true)
  })

  it('shows a refused decision on its item, and reads the list again', async () => {
    queue().exchanges = [claim('x-gone'), claim('x-other')]
    rhizome.state.decided = ['x-gone']
    const { wrapper } = await mountAdmin()
    // Something else arrives meanwhile.
    queue().source_requests = [{ key: 'k2', source: grace }]
    const item = () => wrapper.find('[data-test="approvals-decide"][data-id="x-gone"]')
    await item().find('[data-test="approvals-decline"]').trigger('click')
    await vi.waitFor(() => expect(item().find('[data-test="admin-status"]').exists()).toBe(true))
    expect(item().find('[data-test="admin-status"]').text()).toBe('Exchange is outside this view')
    expect(wrapper.find('[data-test="approvals-decide"][data-id="x-other"] [data-test="admin-status"]').exists()).toBe(false)
    expect(exchange('x-gone').status).toBe('held')
    await vi.waitFor(() => expect(find(wrapper, 'approvals-request').exists()).toBe(true))
  })

  it('keeps every decision closed until the list is read again', async () => {
    queue().exchanges = [claim('x-one'), claim('x-two')]
    const { wrapper } = await mountAdmin()
    let open
    const gate = new Promise((resolve) => { open = resolve })
    let reads = 0
    server.use(...rhizome({
      'GET /api/fourthought/exchanges': async () => {
        reads++
        await gate
        return HttpResponse.json(rhizome.state.exchanges)
      }
    }))
    const item = (id) => wrapper.find(`[data-test="approvals-decide"][data-id="${id}"]`)
    await item('x-one').find('[data-test="approvals-approve"]').trigger('click')
    await vi.waitFor(() => expect(reads).toBe(1))
    await flushPromises()
    // The approved claim is still on screen while the list is read again.
    expect(item('x-one').exists()).toBe(true)
    const buttons = wrapper.findAll('[data-test="approvals-approve"], [data-test="approvals-decline"]')
    expect(buttons.length).toBeGreaterThan(0)
    expect(buttons.every((b) => b.attributes('disabled') !== undefined)).toBe(true)
    open()
    await vi.waitFor(() => expect(item('x-one').exists()).toBe(false))
    expect(item('x-two').find('[data-test="approvals-approve"]').attributes('disabled')).toBeUndefined()
  })

  it('will not approve a claim while this node\'s speakers cannot be read', async () => {
    queue().exchanges = [claim()]
    server.use(...rhizome({ 'GET /api/admin/source-recognition': () => HttpResponse.json({ error: 'speakers are unavailable' }, { status: 502 }) }))
    const { wrapper } = await mountAdmin()
    const item = find(wrapper, 'approvals-decide')
    expect(item.find('[data-test="approvals-candidates-error"]').text()).toBe('speakers are unavailable')
    expect(item.find('[data-test="approvals-approve"]').attributes('disabled')).toBeDefined()
    expect(item.find('[data-test="approvals-decline"]').attributes('disabled')).toBeUndefined()
  })

  it('says nothing waits when the queue is empty, or the node has no queue', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'approvals-empty').text()).toBe('Nothing waits for you')
    wrapper.unmount()
    rhizome.state.exchanges = null
    const again = await mountAdmin()
    expect(find(again.wrapper, 'approvals-empty').text()).toBe('Nothing waits for you')
    expect(find(again.wrapper, 'admin-error').exists()).toBe(false)
  })

  it('names a node and a speaker it has no name for in general terms', async () => {
    queue().exchanges = [held('x-far', {
      action: 'claim',
      peer_id: 'peer-9',
      actor: { source_id: 'fourthought:speaker:hal' },
      sources: [
        { key: 'k1', node_id: 'peer-9', source_id: 'fourthought:speaker:hal', name: 'Hal', local_speaker_id: null },
        { key: 'k2', node_id: 'peer-8', source_id: 'fourthought:speaker:ivy', name: 'Ivy', local_speaker_id: null },
        { key: 'k3', ...grace, local_speaker_id: null }
      ]
    })]
    queue().source_requests = [{ key: 'k4', source: { ...grace, node_id: 'peer-7' } }]
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'approvals-request').text()).toContain('Grace · another node')
    const item = find(wrapper, 'approvals-decide')
    expect(item.text()).toContain('Historical claim · another node')
    expect(item.text()).toContain('another speaker is claiming past stakes.')
    expect(item.findAllComponents({ name: 'QSelect' }).map((select) => select.props('label'))).toEqual([
      'Hal · another node', 'Ivy · source node', 'Grace · Peer One'
    ])
  })

  it("says why this node's approvals could not be read", async () => {
    server.use(...rhizome({ 'GET /api/fourthought/exchanges': () => HttpResponse.json({ error: 'database is locked' }, { status: 500 }) }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe('database is locked')
    expect(find(wrapper, 'approvals-empty').exists()).toBe(false)
    expect(wrapper.find('.q-skeleton').exists()).toBe(false)
  })

  it('says the approvals could not be read when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'exchanges').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe("This node's approvals could not be read.")
  })

  it('still lists what waits when the connected nodes cannot be read, naming their node in general terms', async () => {
    queue().exchanges = [claim()]
    server.use(...rhizome({ 'GET /api/rhizome/v1/peers': () => HttpResponse.json({ error: 'peers are unavailable' }, { status: 502 }) }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'approvals-decide').text()).toContain('Historical claim · another node')
    expect(find(wrapper, 'admin-error').exists()).toBe(false)
  })

  it('names nodes in general terms when the node lists no connected nodes', async () => {
    queue().exchanges = [claim()]
    server.use(...rhizome({ 'GET /api/rhizome/v1/peers': () => HttpResponse.json({}) }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'approvals-decide').text()).toContain('Historical claim · another node')
  })

  it("says this node's speakers could not be read when the failure gives no reason", async () => {
    queue().exchanges = [claim()]
    vi.spyOn(useRhizome(), 'recognitionCandidates').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'approvals-candidates-error').text()).toBe("This node's speakers could not be read.")
  })

  it("offers this node's accounts when the node lists no speakers, and only a new source when it lists neither", async () => {
    queue().exchanges = [claim()]
    vi.spyOn(useRhizome(), 'recognitionCandidates')
      .mockResolvedValueOnce({ accounts: [{ speaker_id: 'spk-alice', name: 'Alice' }] })
      .mockResolvedValueOnce({})
    const { wrapper } = await mountAdmin()
    const options = () => find(wrapper, 'approvals-decide').findComponent({ name: 'QSelect' }).props('options').map((o) => o.label)
    expect(options()).toEqual(['New source', 'Alice'])
    wrapper.unmount()
    const again = await mountAdmin()
    expect(find(again.wrapper, 'approvals-decide').findComponent({ name: 'QSelect' }).props('options').map((o) => o.label)).toEqual(['New source'])
  })

  it('approves a claim that lists no sources with nothing to choose', async () => {
    queue().exchanges = [held('x-bare', { action: 'claim', sources: undefined })]
    const decide = vi.spyOn(useRhizome(), 'decideExchange').mockImplementation(async () => {
      queue().exchanges[0].approved = true
      return queue().exchanges[0]
    })
    const { wrapper } = await mountAdmin()
    const item = find(wrapper, 'approvals-decide')
    expect(item.findAllComponents({ name: 'QSelect' })).toHaveLength(0)
    await item.find('[data-test="approvals-approve"]').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'approvals-waiting').exists()).toBe(true))
    expect(decide).toHaveBeenCalledWith('x-bare', true, {})
  })

  it('decides once when pressed twice before the page updates', async () => {
    queue().source_requests = [{ key: 'k2', source: grace }]
    const decide = vi.spyOn(useRhizome(), 'decideSource')
    const { wrapper } = await mountAdmin()
    const approve = find(wrapper, 'approvals-request').find('[data-test="approvals-approve"]')
    approve.trigger('click')
    await approve.trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'approvals-request').exists()).toBe(false))
    expect(decide).toHaveBeenCalledTimes(1)
    expect(rhizome.state.recognitionDecisions).toEqual([{ key: 'k2', approve: true }])
  })
})

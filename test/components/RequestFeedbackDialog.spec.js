import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import RequestFeedbackDialog from 'src/components/RequestFeedbackDialog.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const LOCAL = { id: 1, thought: 'The river is rising.', tier: 'local', stake_id: 'fourthought:stake:abc:1' }

async function openDialog (entry = LOCAL, { modelValue = true } = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  return mount(RequestFeedbackDialog, { props: { modelValue, entry }, attachTo: document.body, global: { plugins: plugins() } })
}

async function mountDialog (entry = LOCAL) {
  const wrapper = await openDialog(entry)
  await vi.waitFor(() => expect(inBody('speaker-option').length).toBeGreaterThan(0))
  return wrapper
}

function feedbackPosts () {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/feedback') seen.push(request.url)
  })
  return seen
}

async function tickFirst (wrapper) {
  wrapper.findAllComponents({ name: 'QCheckbox' })[0].vm.$emit('update:modelValue', true)
  await flushPromises()
}

const inBody = (name) => [...document.body.querySelectorAll(`[data-test="${name}"]`)]
const sendButton = () => inBody('request-send')[0]

describe('RequestFeedbackDialog', () => {
  it('lists the speakers this node can reach, unable to pick one whose node needs an update', async () => {
    await mountDialog()
    const options = inBody('speaker-option').map((el) => el.textContent.trim())
    expect(options[0]).toBe('Carol · Peer One')
    expect(options[1]).toContain('Node update needed for feedback')
    expect(inBody('speaker-option')[1].getAttribute('aria-disabled')).toBe('true')
    expect(sendButton().disabled).toBe(true)
  })

  it('animates its height to follow the list as a search narrows it', async () => {
    const observers = []
    vi.stubGlobal('ResizeObserver', class {
      constructor (callback) { this.callback = callback; observers.push(this) }
      observe (el) { this.el = el }
      disconnect () {}
    })
    try {
      await mountDialog()
      const sizer = inBody('speakers-sizer')[0]
      const observer = observers.find((o) => sizer.contains(o.el))
      Object.defineProperty(observer.el, 'offsetHeight', { configurable: true, value: 96 })
      observer.callback()
      await vi.waitFor(() => expect(sizer.style.height).toBe('96px'))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('finds speakers by name', async () => {
    const wrapper = await mountDialog()
    wrapper.findComponent({ name: 'QInput' }).vm.$emit('update:modelValue', 'car')
    await flushPromises()
    expect(inBody('speaker-option')).toHaveLength(1)
  })

  it('asks the chosen speakers about this node\'s thought, then says where to follow it', async () => {
    const wrapper = await mountDialog()
    wrapper.findAllComponents({ name: 'QCheckbox' })[0].vm.$emit('update:modelValue', true)
    await flushPromises()
    sendButton().click()
    await vi.waitFor(() => expect(inBody('request-message')[0]?.textContent.trim()).toBe('Request queued. Delivery status is in Notifications.'))
    expect(rhizome.state.feedbackRequests).toEqual([expect.objectContaining({
      target: { node_id: 'rhizome:home', thought: 'fourthought:stake:abc:1' },
      recipients: [{ node_id: 'peer-1', source_id: 'src-carol' }],
      action: 'either',
      note: ''
    })])
    expect(rhizome.state.feedbackRequests[0].request_id).toBeTruthy()
    expect(sendButton().disabled).toBe(true)
  })

  it('addresses a peer\'s thought at its peer', async () => {
    const wrapper = await mountDialog({ id: 'fourthought:stake:p:9', remote: true, peer_id: 'peer-1', thought: 'Far away.' })
    wrapper.findAllComponents({ name: 'QCheckbox' })[0].vm.$emit('update:modelValue', true)
    await flushPromises()
    sendButton().click()
    await vi.waitFor(() => expect(rhizome.state.feedbackRequests).toHaveLength(1))
    expect(rhizome.state.feedbackRequests[0].target).toEqual({ node_id: 'peer-1', thought: 'fourthought:stake:p:9' })
  })

  it('shows the node\'s refusal', async () => {
    rhizome.state.accounts.find((a) => a.account.login_name === 'alice').access.stake = false
    const wrapper = await mountDialog()
    wrapper.findAllComponents({ name: 'QCheckbox' })[0].vm.$emit('update:modelValue', true)
    await flushPromises()
    sendButton().click()
    await vi.waitFor(() => expect(inBody('request-message')[0]?.textContent).toContain('staking access is required to request feedback'))
  })

  it('leaves out speakers the node says cannot be asked', async () => {
    rhizome.state.accessibleSpeakers = {
      speakers: [
        { serving_node_id: 'peer-1', source_id: 'src-iris', username: 'Iris', feedback_eligible: false },
        { serving_node_id: 'peer-1', source_id: 'src-carol', username: 'Carol', feedback_eligible: true }
      ]
    }
    await mountDialog()
    expect(inBody('speaker-option').map((el) => el.textContent.trim())).toEqual(['Carol · peer-1'])
  })

  it('names speakers and nodes it has no names for', async () => {
    rhizome.state.accessibleSpeakers = {
      speakers: [
        { serving_node_id: 'peer-2', source_id: 'src-anon' },
        { serving_node_id: 'peer-2', speaker_key: 'k-old', username: 'dave' }
      ]
    }
    await mountDialog()
    const options = inBody('speaker-option').map((el) => el.textContent.trim())
    expect(options[0]).toBe('Speaker · peer-2')
    expect(options[1]).toContain('dave · peer-2')
    expect(options[1]).toContain('Node update needed for feedback')
    expect(inBody('speakers-status')).toHaveLength(0)
  })

  it('says when the node has no other speakers', async () => {
    rhizome.state.accessibleSpeakers = {}
    let answered = false
    server.events.on('response:mocked', ({ request }) => {
      if (new URL(request.url).pathname === '/api/fourthought/accessible-speakers') answered = true
    })
    await openDialog()
    await vi.waitFor(() => expect(answered).toBe(true))
    await flushPromises()
    expect(document.body.querySelector('.request-feedback .q-spinner')).toBeNull()
    expect(inBody('no-speakers')).toHaveLength(1)
    expect(inBody('no-speakers')[0].textContent.trim()).toBe('No other speakers to ask yet.')
  })

  it('says which nodes it could not reach and which need an update', async () => {
    rhizome.state.accessibleSpeakers.nodes = [
      { node_id: 'peer-1', name: 'Peer One', available: false },
      { node_id: 'peer-2', available: false },
      { node_id: 'peer-3', name: 'Peer Three', feedback_supported: false },
      { node_id: 'peer-4', feedback_supported: false }
    ]
    await mountDialog()
    expect(inBody('speakers-status').map((el) => el.textContent.trim())).toEqual([
      'Could not reach: Peer One, peer-2',
      'Feedback requires an update on: Peer Three, peer-4'
    ])
  })

  it('shows why the speakers could not be loaded', async () => {
    server.use(...rhizome({ 'GET /api/fourthought/accessible-speakers': () => HttpResponse.json({ error: 'node is busy' }, { status: 503 }) }))
    await openDialog()
    await vi.waitFor(() => expect(inBody('request-message')[0]?.textContent.trim()).toBe('node is busy'))
    expect(inBody('request-message')[0].classList.contains('text-negative')).toBe(true)
    expect(inBody('no-speakers')).toHaveLength(1)
  })

  it('lists every speaker again when the search is cleared', async () => {
    const wrapper = await mountDialog()
    const input = wrapper.findComponent({ name: 'QInput' })
    input.vm.$emit('update:modelValue', 'car')
    await flushPromises()
    expect(inBody('speaker-option')).toHaveLength(1)
    input.vm.$emit('update:modelValue', null)
    await flushPromises()
    expect(inBody('speaker-option')).toHaveLength(2)
  })

  it('cannot send once the only chosen speaker is unticked', async () => {
    const wrapper = await mountDialog()
    await tickFirst(wrapper)
    expect(sendButton().disabled).toBe(false)
    await tickFirst(wrapper)
    expect(sendButton().disabled).toBe(true)
  })

  it('sends nothing with no speaker chosen, and only once while a request is on its way', async () => {
    const posts = feedbackPosts()
    const wrapper = await mountDialog()
    await wrapper.vm.send()
    expect(posts).toHaveLength(0)
    await tickFirst(wrapper)
    await Promise.all([wrapper.vm.send(), wrapper.vm.send()])
    expect(posts).toHaveLength(1)
    expect(rhizome.state.feedbackRequests).toHaveLength(1)
  })

  it('asks for a reload when this node\'s thought has no share address', async () => {
    const wrapper = await mountDialog({ id: 2, thought: 'Unshared.', tier: 'local' })
    await tickFirst(wrapper)
    sendButton().click()
    await vi.waitFor(() => expect(inBody('request-message')[0]?.textContent.trim()).toBe('Reload the thought to get its share address.'))
    expect(rhizome.state.feedbackRequests).toHaveLength(0)
    expect(sendButton().disabled).toBe(false)
  })

  it('says so when the node queued no requests', async () => {
    server.use(...rhizome({ 'POST /api/feedback': () => HttpResponse.json({}, { status: 202 }) }))
    const wrapper = await mountDialog()
    await tickFirst(wrapper)
    sendButton().click()
    await vi.waitFor(() => expect(inBody('request-message')[0]?.textContent.trim()).toBe('No requests were queued.'))
  })

  it('makes up a request id where the browser gives it no UUID', async () => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(undefined)
    const wrapper = await mountDialog()
    await tickFirst(wrapper)
    sendButton().click()
    await vi.waitFor(() => expect(rhizome.state.feedbackRequests).toHaveLength(1))
    expect(rhizome.state.feedbackRequests[0].request_id).toMatch(/^[0-9a-f]+-[0-9a-f]+$/)
  })

  it('starts over for another thought while open, and waits to be opened while closed', async () => {
    const seen = []
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/api/fourthought/accessible-speakers') seen.push(request.url)
    })
    const wrapper = await mountDialog()
    await tickFirst(wrapper)
    expect(seen).toHaveLength(1)
    await wrapper.setProps({ entry: { ...LOCAL, id: 3 } })
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    await vi.waitFor(() => expect(sendButton().disabled).toBe(true))
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ entry: { ...LOCAL, id: 4 } })
    await flushPromises()
    expect(seen).toHaveLength(2)
  })

  it('asks to close from its close button', async () => {
    const wrapper = await mountDialog()
    document.body.querySelector('.request-feedback button[aria-label="Close"]').click()
    await vi.waitFor(() => expect(wrapper.emitted('update:modelValue')).toEqual([[false]]))
  })

  it('keeps its natural height where the browser has no ResizeObserver', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    try {
      await mountDialog()
      expect(inBody('speakers-sizer')[0].getAttribute('style') ?? '').not.toContain('height')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

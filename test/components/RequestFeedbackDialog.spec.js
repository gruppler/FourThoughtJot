import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import RequestFeedbackDialog from 'src/components/RequestFeedbackDialog.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const LOCAL = { id: 1, thought: 'The river is rising.', tier: 'local', stake_id: 'fourthought:stake:abc:1' }

async function mountDialog (entry = LOCAL) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const wrapper = mount(RequestFeedbackDialog, { props: { modelValue: true, entry }, attachTo: document.body, global: { plugins: plugins() } })
  await vi.waitFor(() => expect(inBody('speaker-option').length).toBeGreaterThan(0))
  return wrapper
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
})

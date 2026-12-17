import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import NotificationsButton from 'src/components/NotificationsButton.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const Stub = { name: 'Stub', render: () => null }
const record = (id, fields = {}) => ({
  id,
  direction: 'in',
  status: 'unread',
  event: 'request',
  action: 'either',
  note: '',
  created_at: 1765000000,
  sender: { node_id: 'peer-1', source_id: 'src-carol', name: 'Carol' },
  target: { node_id: 'rhizome:home', thought: 'fourthought:stake:abc:1' },
  ...fields
})

async function mountButton (box, login = 'alice') {
  rhizome.signIn(login)
  rhizome.state.feedback[login === 'ada' ? 'spk-operator' : 'spk-alice'] = box
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/', component: Stub }, { path: '/t/:id', component: Stub }, { path: '/admin/network', component: Stub }])
  await router.push('/')
  const wrapper = mount({ render: () => [h(NotificationsButton), h(RouterView)] }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const inBody = (name) => [...document.body.querySelectorAll(`[data-test="${name}"]`)]
async function openMenu (wrapper) {
  await wrapper.find('[data-test="notifications"]').trigger('click')
  await vi.waitFor(() => expect(inBody('notifications-list')).toHaveLength(1))
}

describe('NotificationsButton', () => {
  it('counts unread notifications on the button', async () => {
    const { wrapper } = await mountButton({ incoming: [record('a'), record('b', { status: 'read' })], outgoing: [] })
    expect(wrapper.find('[data-test="unread"]').text()).toBe('1')
    expect(wrapper.find('[data-test="notifications"]').attributes('aria-label')).toBe('1 unread notification')
  })

  it('shows no count without unread notifications', async () => {
    const { wrapper } = await mountButton({ incoming: [], outgoing: [] })
    expect(wrapper.find('[data-test="unread"]').exists()).toBe(false)
    await openMenu(wrapper)
    expect(inBody('notifications-empty')[0].textContent).toContain('No notifications yet.')
  })

  it('words each kind of notification like Rhizome', async () => {
    const { wrapper } = await mountButton({
      incoming: [
        record('a', { action: 'vote', note: 'Please weigh in' }),
        record('b', { event: 'reply', sender: { name: 'Dan' } }),
        record('c', { event: 'vote', sender: { name: 'Eve' } }),
        record('m', { event: 'mention', sender: { name: 'Fay' } }),
        record('d', { status: 'dismissed' })
      ],
      outgoing: [record('o', { direction: 'out', status: 'pending', action: 'either', recipients: ['Carol', 'Dan'], error: 'peer offline' })]
    })
    await openMenu(wrapper)
    const titles = inBody('notification').map((el) => el.querySelector('.q-item__label').textContent.trim())
    expect(titles).toEqual(['Carol requested a vote', 'Dan replied to your thought', 'Eve voted on your thought', 'Fay mentioned you'])
    expect(inBody('notification')[0].textContent).toContain('Please weigh in')
    const sent = inBody('sent-request')[0].textContent
    expect(sent).toContain('Requested feedback from Carol, Dan')
    expect(sent).toContain('Waiting to deliver: peer offline')
    expect(sent).toContain('Thought preview unavailable.')
  })

  it('shows a short version of the thought each request asks about', async () => {
    const { wrapper } = await mountButton({
      incoming: [
        record('a', { target: { node_id: 'rhizome:home', thought: '1' } }),
        record('b', { event: 'reply', target: { node_id: 'rhizome:home', thought: '1' } }),
        record('c', { target: { node_id: 'rhizome:home', thought: '404' } })
      ],
      outgoing: []
    })
    await openMenu(wrapper)
    await vi.waitFor(() => expect(inBody('notification-preview')[0]?.textContent).toContain('The river is rising.'))
    const rows = inBody('notification')
    expect(rows[0].querySelector('[data-test="notification-preview"] .q-avatar')).not.toBeNull()
    expect(rows[1].querySelector('[data-test="notification-preview"]')).toBeNull()
    await vi.waitFor(() => expect(rows[2].querySelector('[data-test="notification-preview"]')).toBeNull())
  })

  it('opens a request\'s thought, marking it read', async () => {
    const { router, wrapper } = await mountButton({ incoming: [record('a')], outgoing: [] })
    await openMenu(wrapper)
    inBody('notification')[0].click()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/t/fourthought%3Astake%3Aabc%3A1?feedback=a'))
    await vi.waitFor(() => expect(rhizome.state.feedback['spk-alice'].incoming[0].status).toBe('read'))
  })

  it('opens a peer\'s thought through the peer, dismissing a reply', async () => {
    const { router, wrapper } = await mountButton({
      incoming: [record('a', { event: 'reply', target: { node_id: 'peer-1', thought: 'fourthought:stake:p:2' } })],
      outgoing: []
    })
    await openMenu(wrapper)
    inBody('notification')[0].click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ peer: 'peer-1', feedback: 'a' }))
    await vi.waitFor(() => expect(rhizome.state.feedback['spk-alice'].incoming[0].status).toBe('dismissed'))
  })

  it('dismisses or clears with the close button, without opening the thought', async () => {
    const { router, wrapper } = await mountButton({ incoming: [record('a')], outgoing: [record('o', { direction: 'out', status: 'delivered', recipients: ['Carol'] })] })
    await openMenu(wrapper)
    inBody('notification-dismiss')[0].click()
    inBody('sent-clear')[0].click()
    await vi.waitFor(() => expect(inBody('notification')).toHaveLength(0))
    await vi.waitFor(() => expect(inBody('sent-request')).toHaveLength(0))
    expect(wrapper.find('[data-test="unread"]').exists()).toBe(false)
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('opens a sent request\'s thought from its row', async () => {
    const { router, wrapper } = await mountButton({ incoming: [], outgoing: [record('o', { direction: 'out', status: 'delivered', recipients: ['Carol'] })] })
    await openMenu(wrapper)
    inBody('sent-request')[0].click()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/t/fourthought%3Astake%3Aabc%3A1'))
  })

  describe('for administrators', () => {
    const asking = (fields = {}) => record('conn-1', {
      event: 'connection',
      action: 'decide',
      note: 'https://willow.test:4445',
      sender: { node_id: 'rhizome:willow', name: 'Willow' },
      target: { node_id: 'rhizome:willow', thought: '' },
      ...fields
    })

    it('says who asks to connect, and approves it there', async () => {
      rhizome.state.pairRequests = [{ node_id: 'rhizome:willow', name: 'Willow', address: 'https://willow.test:4445', fingerprint: 'abcd' }]
      const { wrapper } = await mountButton({ incoming: [asking()], outgoing: [] }, 'ada')
      await openMenu(wrapper)
      const item = inBody('notification')[0]
      expect(item.textContent).toContain('Willow asks to connect')
      expect(item.textContent).toContain('For administrators')
      expect(item.textContent).toContain('https://willow.test:4445')
      inBody('notification-approve')[0].click()
      await vi.waitFor(() => expect(rhizome.state.pairDecisions).toEqual([{ node_id: 'rhizome:willow', approved: true }]))
      // The node completes it, and it leaves the menu.
      await vi.waitFor(() => expect(inBody('notification')).toHaveLength(0))
      expect(rhizome.state.peers.map((p) => p.node_id)).toContain('rhizome:willow')
    })

    it('opens Network at the asking node', async () => {
      const { router, wrapper } = await mountButton({ incoming: [asking()], outgoing: [] }, 'ada')
      await openMenu(wrapper)
      inBody('notification')[0].click()
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/admin/network'))
      expect(router.currentRoute.value.query).toEqual({ notification: 'conn-1', request: 'rhizome:willow' })
    })

    it('words turned-away listeners, with no decision to make', async () => {
      const { wrapper } = await mountButton({ incoming: [asking({ id: 'l-1', event: 'listeners', note: '48 of 48 listening, 3 turned away' })], outgoing: [] }, 'ada')
      await openMenu(wrapper)
      expect(inBody('notification')[0].textContent).toContain('Live feed pages were turned away')
      expect(inBody('notification-approve')).toHaveLength(0)
    })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import ICONS from 'src/icons.js'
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

  it('names the notifications in the button\'s tooltip, and each close button in its own', async () => {
    const { wrapper } = await mountButton({ incoming: [record('a')], outgoing: [record('o', { direction: 'out', status: 'delivered', recipients: ['Carol'] })] })
    const tip = async (tooltip) => {
      tooltip.vm.show()
      await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
      const text = document.body.querySelector('.q-tooltip').textContent
      tooltip.vm.hide()
      await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).toBeNull())
      return text
    }
    expect(await tip(wrapper.findComponent(QTooltip))).toBe('1 unread notification')
    await openMenu(wrapper)
    const [, dismiss, clear] = wrapper.findAllComponents(QTooltip)
    expect(await tip(dismiss)).toBe('Dismiss')
    expect(await tip(clear)).toBe('Clear')
  })

  it('words a notification from an unnamed sender, without a date, and a sent request without recipients', async () => {
    const { wrapper } = await mountButton({
      incoming: [record('a', { event: 'reply', sender: {}, created_at: null, recipient_name: 'the Garden group' })],
      outgoing: [record('o', { direction: 'out', status: 'delivered', recipients: undefined, thought_preview: 'The river is rising.' })]
    })
    await openMenu(wrapper)
    const item = inBody('notification')[0]
    expect(item.querySelector('.q-item__label').textContent.trim()).toBe('Someone replied to your thought')
    expect(item.querySelectorAll('.q-item__label')[1].textContent.trim()).toBe('For the Garden group ·')
    const sent = inBody('sent-request')[0].textContent
    expect(sent).toContain('Requested feedback from')
    expect(sent).toContain('The river is rising.')
    expect(sent).not.toContain('Thought preview unavailable.')
  })

  it('names who staked each previewed thought as best it can, with its type\'s icon', async () => {
    const entries = {
      11: { id: 11, type: 'question', thought: 'Named locally.', local_username: 'carol-local' },
      12: { id: 12, type: 'mystery', thought: 'Only an id.', speaker_id: 'spk-dan' },
      13: { id: 13, type: 'statement', thought: 'Nobody.' }
    }
    const at = (id) => ({ target: { node_id: 'rhizome:home', thought: String(id) } })
    rhizome.signIn('alice')
    await useSessionStore().init()
    vi.spyOn(useRhizome(), 'thread').mockImplementation(async (id) => ({ focus_id: id, nodes: [entries[id]] }))
    const { wrapper } = await mountButton({ incoming: [record('a', at(11)), record('b', at(12)), record('c', at(13))], outgoing: [] })
    await openMenu(wrapper)
    await vi.waitFor(() => expect(inBody('notification-preview').map((el) => el.querySelector('.ellipsis')?.textContent)).toEqual(['carol-local', 'spk-dan', '']))
    const icons = wrapper.findAllComponents({ name: 'QAvatar' }).map((avatar) => avatar.props('icon'))
    expect(icons).toEqual([ICONS.question, ICONS.category, ICONS.statement])
  })

  it('reads the connected nodes once, opening a thought through them', async () => {
    const { router, wrapper } = await mountButton({
      incoming: [
        record('a', { event: 'reply', target: { node_id: 'peer-1', thought: 'fourthought:stake:p:2' } }),
        record('b', { target: { node_id: 'rhizome:home', thought: '1' } })
      ],
      outgoing: []
    })
    const feed = useFeedStore()
    await feed.loadPeers()
    const loadPeers = vi.spyOn(feed, 'loadPeers')
    await openMenu(wrapper)
    // Shown, the menu previews the request's thought.
    await vi.waitFor(() => expect(inBody('notification-preview')[0]?.textContent).toContain('The river is rising.'))
    inBody('notification')[0].click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ peer: 'peer-1', feedback: 'a' }))
    expect(loadPeers).not.toHaveBeenCalled()
  })

  it('marks a notification without a thought, staying where it is', async () => {
    const { router, wrapper } = await mountButton({ incoming: [record('a', { event: 'vote', target: { node_id: 'rhizome:home', thought: '' } })], outgoing: [] })
    await openMenu(wrapper)
    inBody('notification')[0].click()
    await vi.waitFor(() => expect(rhizome.state.feedback['spk-alice'].incoming[0].status).toBe('dismissed'))
    expect(router.currentRoute.value.fullPath).toBe('/')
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

    it('rejects a node asking to connect, naming an unnamed one', async () => {
      rhizome.state.pairRequests = [{ node_id: 'rhizome:willow', name: '', address: 'https://willow.test:4445', fingerprint: 'abcd' }]
      const { wrapper } = await mountButton({ incoming: [asking({ sender: { node_id: 'rhizome:willow' } })], outgoing: [] }, 'ada')
      await openMenu(wrapper)
      expect(inBody('notification')[0].textContent).toContain('A Rhizome node asks to connect')
      inBody('notification-reject')[0].click()
      await vi.waitFor(() => expect(rhizome.state.pairDecisions).toEqual([{ node_id: 'rhizome:willow', approved: false }]))
      await vi.waitFor(() => expect(inBody('notification')).toHaveLength(0))
      expect(rhizome.state.peers.map((p) => p.node_id)).not.toContain('rhizome:willow')
    })

    it('says why a decision failed, keeping the request to decide again', async () => {
      // The node no longer has the request.
      rhizome.state.pairRequests = []
      const { wrapper } = await mountButton({ incoming: [asking()], outgoing: [] }, 'ada')
      await openMenu(wrapper)
      inBody('notification-approve')[0].click()
      await vi.waitFor(() => expect(inBody('notification-decide-error')[0]?.textContent.trim()).toBe('pairing request not found'))
      expect(inBody('notification-approve')[0].disabled).toBe(false)
      vi.spyOn(useRhizome(), 'decidePairRequest').mockRejectedValue(new Error(''))
      inBody('notification-reject')[0].click()
      await vi.waitFor(() => expect(inBody('notification-decide-error')[0]?.textContent.trim()).toBe('Could not decide the request'))
    })
  })
})

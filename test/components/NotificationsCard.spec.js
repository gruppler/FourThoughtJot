import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QToggle } from 'quasar'
import { http, HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { useNotificationSettingsStore } from 'src/stores/notification-settings.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import NotificationsCard from 'src/components/NotificationsCard.vue'

installQuasarPlugin()

const ENDPOINT = 'https://push.example/sub/1'

// A browser with a service worker and push: `permission` is what the user answers.
function stubPush ({ permission = 'granted', current = null } = {}) {
  let subscription = current
  const make = (key) => ({
    endpoint: ENDPOINT,
    options: { applicationServerKey: key.buffer },
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => { subscription = null; return true })
  })
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async ({ applicationServerKey }) => (subscription = make(applicationServerKey)))
  }
  vi.stubGlobal('PushManager', function PushManager () {})
  const Notification = { permission: permission === 'granted' && current ? 'granted' : 'default', requestPermission: vi.fn(async () => { Notification.permission = permission; return permission }) }
  vi.stubGlobal('Notification', Notification)
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ pushManager }) } })
  return { pushManager, Notification, current: () => subscription }
}

beforeEach(() => atNodeOrigin())
afterEach(async () => {
  vi.unstubAllGlobals()
  delete navigator.serviceWorker
  await resetApp()
})

async function mountCard () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const wrapper = mount(NotificationsCard, { global: { plugins: plugins() } })
  await flushPromises()
  return wrapper
}

const toggle = (wrapper, name) => wrapper.findAllComponents(QToggle).find((c) => c.attributes('data-test') === name)
const speakerId = () => useSessionStore().speakerId

describe('NotificationsCard', () => {
  it("saves which events reach the inbox, and puts a switch back when saving fails", async () => {
    const wrapper = await mountCard()
    expect(['notify-replies', 'notify-votes', 'notify-mentions'].map((n) => toggle(wrapper, n).props('modelValue'))).toEqual([true, true, true])
    toggle(wrapper, 'notify-votes').vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(rhizome.state.notificationSettings[speakerId()]).toEqual({ votes: false })
    expect(toggle(wrapper, 'notify-votes').props('modelValue')).toBe(false)

    rhizome.state.notificationSettings = null
    toggle(wrapper, 'notify-replies').vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(toggle(wrapper, 'notify-replies').props('modelValue')).toBe(true)
    expect(wrapper.find('[data-test="notifications-message"]').text()).toContain("Couldn't save")
  })

  it('is hidden on a node without notification settings', async () => {
    rhizome.state.notificationSettings = null
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="notifications-card"]').exists()).toBe(false)
  })

  it("subscribes this browser with the node's key, and unsubscribes it", async () => {
    const push = stubPush()
    const wrapper = await mountCard()
    expect(toggle(wrapper, 'notify-push').props('modelValue')).toBe(false)
    expect(wrapper.find('[data-test="push-help"]').text()).toBe('Shows these on this device even when Jot is closed.')
    toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(push.Notification.requestPermission).toHaveBeenCalled()
    expect(push.pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }))
    expect(rhizome.state.pushSubscriptions[speakerId()]).toEqual([{ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }])
    expect(toggle(wrapper, 'notify-push').props('modelValue')).toBe(true)

    toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(rhizome.state.pushSubscriptions[speakerId()]).toEqual([])
    expect(push.current()).toBeNull()
    expect(toggle(wrapper, 'notify-push').props('modelValue')).toBe(false)
  })

  it('says when notifications are blocked, or push is missing', async () => {
    stubPush({ permission: 'denied' })
    let wrapper = await mountCard()
    toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(wrapper.find('[data-test="push-help"]').text()).toBe("Notifications are blocked for Jot in this browser's site settings.")
    expect(toggle(wrapper, 'notify-push').props('disable')).toBe(true)
    wrapper.unmount()
    vi.unstubAllGlobals()
    delete navigator.serviceWorker

    wrapper = mount(NotificationsCard, { global: { plugins: plugins() } })
    await flushPromises()
    expect(wrapper.find('[data-test="push-help"]').text()).toBe("This browser can't show alerts from Jot.")
    expect(toggle(wrapper, 'notify-push').props('disable')).toBe(true)
  })

  it('says why this browser did not subscribe', async () => {
    const push = stubPush({ permission: 'default' })
    const wrapper = await mountCard()
    toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(wrapper.find('[data-test="notifications-message"]').text()).toContain("Notifications weren't allowed")
    expect(toggle(wrapper, 'notify-push').props('modelValue')).toBe(false)

    push.Notification.requestPermission = vi.fn(async () => { push.Notification.permission = 'granted'; return 'granted' })
    push.pushManager.subscribe = vi.fn(async () => { throw new DOMException('Registration failed - push service not available', 'AbortError') })
    toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(wrapper.find('[data-test="notifications-message"]').text()).toBe(
      "This browser's push service refused: Registration failed - push service not available. Some browsers, such as Chromium builds or Brave, have push turned off.")
    expect(toggle(wrapper, 'notify-push').props('modelValue')).toBe(false)
    expect(rhizome.state.pushSubscriptions[speakerId()]).toBeUndefined()

    // Brave says so, and names the setting that turns push on.
    navigator.brave = { isBrave: async () => true }
    try {
      toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', true)
      await flushPromises()
      expect(wrapper.find('[data-test="notifications-message"]').text()).toContain('brave://settings/privacy')
    } finally {
      delete navigator.brave
    }
  })

  it('shows no push switch when the node offers no push', async () => {
    rhizome.state.pushKey = null
    stubPush()
    const wrapper = await mountCard()
    expect(toggle(wrapper, 'notify-push')).toBeUndefined()
    expect(toggle(wrapper, 'notify-request-push')).toBeUndefined()
  })

  it('turns alerts for feedback requests off and on while this device gets alerts', async () => {
    stubPush()
    const wrapper = await mountCard()
    const requests = () => toggle(wrapper, 'notify-request-push')
    expect(requests().props()).toMatchObject({ modelValue: true, disable: true })
    expect(wrapper.find('[data-test="request-push-help"]').text()).toBe('Requests always reach your inbox; this only stops their alerts.')
    toggle(wrapper, 'notify-push').vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(requests().props('disable')).toBe(false)
    requests().vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(rhizome.state.notificationSettings[speakerId()]).toEqual({ request_push: false })
    expect(requests().props('modelValue')).toBe(false)

    rhizome.state.notificationSettings = null
    requests().vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(requests().props('modelValue')).toBe(false)
    expect(wrapper.find('[data-test="notifications-message"]').text()).toContain("Couldn't save")
  })

  it('has no switch for feedback requests on a node without one', async () => {
    stubPush()
    server.use(http.get('*/api/account/notifications', () =>
      HttpResponse.json({ replies: true, votes: true, mentions: true, push: { available: true, public_key: 'k' } })))
    const wrapper = await mountCard()
    expect(toggle(wrapper, 'notify-push')).toBeDefined()
    expect(toggle(wrapper, 'notify-request-push')).toBeUndefined()
    expect(useNotificationSettingsStore().requestPush).toBeNull()
  })
})

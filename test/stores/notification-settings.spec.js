import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useNotificationSettingsStore } from 'src/stores/notification-settings.js'

beforeEach(async () => {
  atNodeOrigin()
  rhizome.signIn('alice')
  await useSessionStore().init()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  delete navigator.serviceWorker
  await resetApp()
})

const ENDPOINT = 'https://push.example/sub/1'

// A browser with a service worker and push, where the user allows notifications.
function stubPush () {
  let subscription = null
  const pushManager = {
    getSubscription: async () => subscription,
    subscribe: async ({ applicationServerKey }) => (subscription = {
      endpoint: ENDPOINT,
      options: { applicationServerKey: applicationServerKey.buffer },
      toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: async () => { subscription = null; return true }
    })
  }
  vi.stubGlobal('PushManager', function PushManager () {})
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: async () => 'granted' })
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ pushManager }) } })
}

const answer = (data) => server.use(http.get(`${NODE}/api/account/notifications`, () => HttpResponse.json(data)))

describe('notification settings store', () => {
  it('keeps the switches the node leaves out or does not answer as true or false', async () => {
    answer({ replies: false, votes: 'no', push: { available: false } })
    const settings = useNotificationSettingsStore()
    await settings.load()
    expect(settings.available).toBe(true)
    expect(settings.events).toEqual({ replies: false, votes: true, mentions: true })
    expect(settings.publicKey).toBe(null)
    expect(settings.push).toBe('unsupported')
  })

  it('takes no key from a node that offers push without one', async () => {
    answer({ replies: true, votes: true, mentions: true, push: { available: true } })
    const settings = useNotificationSettingsStore()
    await settings.load()
    expect(settings.publicKey).toBe(null)
    expect(settings.push).toBe('unsupported')
  })

  it('marks the settings missing on a node without them', async () => {
    rhizome.state.notificationSettings = null
    const settings = useNotificationSettingsStore()
    await settings.load()
    expect(settings.available).toBe(false)
  })

  it('passes on a failed read other than a missing endpoint', async () => {
    server.use(http.get(`${NODE}/api/account/notifications`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })))
    const settings = useNotificationSettingsStore()
    await expect(settings.load()).rejects.toMatchObject({ kind: 'server' })
    expect(settings.available).toBe(null)
  })

  it('keeps nothing from a read that ends after a reset', async () => {
    rhizome.state.pushKey = 'BKey'
    const settings = useNotificationSettingsStore()
    const reading = settings.load()
    settings.reset()
    await reading
    expect(settings.available).toBe(null)
    expect(settings.publicKey).toBe(null)
  })

  it('ignores a failed read that ends after a reset', async () => {
    server.use(http.get(`${NODE}/api/account/notifications`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })))
    const settings = useNotificationSettingsStore()
    const reading = settings.load()
    settings.reset()
    await expect(reading).resolves.toBeUndefined()
    expect(settings.available).toBe(null)
  })

  it('leaves push alone where the node gave no key', async () => {
    const settings = useNotificationSettingsStore()
    await settings.setPush(true)
    expect(settings.push).toBe('unsupported')
    expect(settings.saving).toBe(false)
  })
  it('saves a switch on the node', async () => {
    const settings = useNotificationSettingsStore()
    await settings.load()
    await settings.set('votes', false)
    expect(settings.events.votes).toBe(false)
    expect(settings.saving).toBe(false)
    expect(rhizome.state.notificationSettings[useSessionStore().speakerId]).toEqual({ votes: false })
  })

  it('moves a switch back when saving it fails', async () => {
    const settings = useNotificationSettingsStore()
    await settings.load()
    server.use(http.put(`${NODE}/api/account/notifications`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })))
    await expect(settings.set('mentions', false)).rejects.toMatchObject({ kind: 'server' })
    expect(settings.events.mentions).toBe(true)
    expect(settings.saving).toBe(false)
  })

  it('subscribes this browser and unsubscribes it again', async () => {
    stubPush()
    rhizome.state.pushKey = 'BKey'
    const settings = useNotificationSettingsStore()
    await settings.load()
    expect(settings.push).toBe('off')
    await settings.setPush(true)
    expect(settings.push).toBe('on')
    expect(rhizome.state.pushSubscriptions[useSessionStore().speakerId]).toEqual([{ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }])
    await settings.setPush(false)
    expect(settings.push).toBe('off')
    expect(settings.saving).toBe(false)
    expect(rhizome.state.pushSubscriptions[useSessionStore().speakerId]).toEqual([])
  })
})

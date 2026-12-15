import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { disablePush, enablePush, pushState } from 'src/services/push.js'

export const NOTIFICATION_EVENTS = Object.freeze(['replies', 'votes', 'mentions'])

/**
 * The signed-in speaker's notification settings on their node: which events
 * reach their inbox (`replies`, `votes`, `mentions`), and whether this
 * browser gets them as push notifications (`push`: 'unsupported', 'blocked',
 * 'off' or 'on'). `requestPush` says whether feedback requests also push
 * (they always reach the inbox); it is null on a node that has no such switch.
 * `available` is false on a node without these settings.
 */
export const useNotificationSettingsStore = defineStore('notificationSettings', () => {
  const available = ref(null)
  const events = ref({ replies: true, votes: true, mentions: true })
  const requestPush = ref(null)
  const publicKey = ref(null)
  const push = ref('unsupported')
  const saving = ref(false)
  let epoch = 0

  function apply (data) {
    for (const key of NOTIFICATION_EVENTS) if (typeof data?.[key] === 'boolean') events.value[key] = data[key]
    requestPush.value = typeof data?.request_push === 'boolean' ? data.request_push : null
    publicKey.value = data?.push?.available ? data.push.public_key ?? null : null
  }

  async function load () {
    const started = epoch
    try {
      const data = await useRhizome().notificationSettings()
      if (started !== epoch) return
      apply(data)
      available.value = true
      push.value = publicKey.value ? await pushState(publicKey.value) : 'unsupported'
    } catch (err) {
      if (started !== epoch) return
      if (err?.kind === 'notFound') available.value = false
      else throw err
    }
  }

  /** Turns `key` on or off on the node; the switch moves at once and back on failure. */
  async function set (key, value) {
    const before = events.value[key]
    events.value[key] = value
    try {
      await save({ [key]: value })
    } catch (err) {
      events.value[key] = before
      throw err
    }
  }

  /** Turns push alerts for feedback requests on or off, like `set`. */
  async function setRequestPush (value) {
    const before = requestPush.value
    requestPush.value = value
    try {
      await save({ request_push: value })
    } catch (err) {
      requestPush.value = before
      throw err
    }
  }

  async function save (fields) {
    saving.value = true
    try {
      apply(await useRhizome().setNotificationSettings(fields))
    } finally {
      saving.value = false
    }
  }

  /** Subscribes or unsubscribes this browser. */
  async function setPush (on) {
    if (!publicKey.value) return
    saving.value = true
    try {
      const client = useRhizome()
      push.value = on
        ? await enablePush(publicKey.value, (subscription) => client.addPushSubscription(subscription))
        : await disablePush((endpoint) => client.removePushSubscription(endpoint))
    } finally {
      saving.value = false
    }
  }

  function reset () {
    epoch++
    available.value = null
    events.value = { replies: true, votes: true, mentions: true }
    requestPush.value = null
    publicKey.value = null
    push.value = 'unsupported'
  }

  return { available, events, requestPush, publicKey, push, saving, load, set, setRequestPush, setPush, reset }
})

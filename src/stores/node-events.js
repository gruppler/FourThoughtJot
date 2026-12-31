import { defineStore } from 'pinia'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'

const RETRY_MS = [2000, 5000, 15000, 30000, 60000]

/** The node sends one every 30 s on a quiet connection, to find pages that have gone. */
const HEARTBEAT = 'heartbeat'
/** Its last word before it closes: signed out, or too many pages listening. */
const REFUSED = 'failed'
/** Only a notification or a peer exchange changed (capability `activity_events`). */
export const ACTIVITY = 'activity'
/** Only this account's conversation or its proposals changed (chat feature `chat_events`). */
export const CHAT = 'chat'

/**
 * The node's feed events on this page's own origin, or null where the page is
 * not served by the node (the extension, which checks on a timer instead):
 * Rhizome takes `/ws/` only from its own origin.
 */
function socketUrl () {
  if (process.env.MODE === 'bex' || typeof globalThis.WebSocket !== 'function') return null
  const { protocol, host } = window.location
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws/fourthought/feed`
}

function typeOf (data) {
  try {
    return JSON.parse(data)?.type
  } catch {
    return undefined
  }
}

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'

/**
 * One `/ws/fourthought/feed` connection for the whole tab, where the node
 * offers it (capability `feed_events`): it takes only a few for each account.
 * Open while anything listens and the page is visible; a dropped one
 * reconnects with growing pauses.
 *
 * `listen({ onEvent, onOpen, onClose })` returns the function that stops
 * listening. `onEvent(type)` says that something changed, not what: a stored
 * thought, or for `ACTIVITY` and `CHAT` no thought. `onOpen` is the time to ask for what
 * changed while there was no connection.
 */
export const useNodeEventsStore = defineStore('node-events', () => {
  const capabilities = useCapabilitiesStore()
  const listeners = new Set()
  let socket = null
  let retry = null
  let attempts = 0

  const tell = (name, ...args) => [...listeners].forEach((listener) => listener[name]?.(...args))
  const connected = () => socket?.readyState === 1

  async function connect () {
    const url = socketUrl()
    const wanted = () => listeners.size > 0 && !socket && visible()
    if (!url || !wanted()) return
    if (!(await capabilities.supports('feed_events').catch(() => false)) || !wanted()) return
    let ws
    try {
      ws = new globalThis.WebSocket(url)
    } catch {
      return
    }
    socket = ws
    const tried = attempts
    ws.onopen = () => {
      if (socket !== ws) return
      attempts = 0
      tell('onOpen')
    }
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return
      const type = typeOf(data)
      // It opened only to be told no: the pauses go on growing.
      if (type === REFUSED) attempts = tried
      else if (type !== HEARTBEAT) tell('onEvent', type)
    }
    ws.onclose = () => {
      if (socket !== ws) return
      socket = null
      tell('onClose')
      if (!listeners.size || !visible()) return
      clearTimeout(retry)
      retry = setTimeout(connect, RETRY_MS[Math.min(attempts++, RETRY_MS.length - 1)])
    }
  }

  function disconnect () {
    clearTimeout(retry)
    const ws = socket
    socket = null
    try { ws?.close() } catch {}
  }

  const onVisibility = () => (visible() ? connect() : disconnect())

  function listen (listener) {
    if (!listeners.size) document.addEventListener('visibilitychange', onVisibility)
    listeners.add(listener)
    connect()
    return () => {
      if (!listeners.delete(listener) || listeners.size) return
      document.removeEventListener('visibilitychange', onVisibility)
      disconnect()
    }
  }

  /** For another account or node: whatever still listens gets a connection of its own. */
  function reset () {
    disconnect()
    attempts = 0
    connect()
  }

  return { listen, connected, reset }
})

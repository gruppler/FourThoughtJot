import { onBeforeUnmount, onMounted } from 'vue'
import { useFeedStore } from 'src/stores/feed.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'

/** How often the feed is checked while visible, without the node's feed events. */
export const POLL_MS = 30000
/** With the events, a slow check still catches anything a dropped socket missed. */
export const SAFETY_MS = 300000
// Events come in bursts (a sync brings many thoughts): one check for each burst.
const SETTLE_MS = 750
const RETRY_MS = [2000, 5000, 15000, 30000, 60000]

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

/** The node sends one every 30 s on a quiet connection, to find pages that have gone. */
const HEARTBEAT = 'heartbeat'
/** Its last word before it closes: signed out, or too many pages listening. */
const REFUSED = 'failed'

function typeOf (data) {
  try {
    return JSON.parse(data)?.type
  } catch {
    return undefined
  }
}

/**
 * Keeps a page told of new thoughts while it is mounted (the feed by default;
 * `onChange` for another page, such as a thread): through the
 * node's `/ws/fourthought/feed` where it offers it (capability
 * `feed_events`), whose messages only say that something changed, so the
 * feed asks again with its own filters and access; else by checking every
 * `POLL_MS`. Nothing runs while the page is hidden; showing it checks at once.
 * A dropped socket reconnects with growing pauses.
 */
export function useFeedListener (onChange = null) {
  const feed = onChange ? null : useFeedStore()
  const capabilities = useCapabilitiesStore()
  let timer = null
  let settle = null
  let retry = null
  let attempts = 0
  let socket = null
  let stopped = false

  const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'

  function check () {
    if (!visible()) return
    if (onChange) onChange()
    else feed.checkNew()
  }

  function schedule () {
    clearTimeout(timer)
    if (stopped || !visible()) return
    timer = setTimeout(() => {
      check()
      schedule()
    }, socket?.readyState === 1 ? SAFETY_MS : POLL_MS)
  }

  function soon () {
    clearTimeout(settle)
    settle = setTimeout(check, SETTLE_MS)
  }

  async function connect () {
    const url = socketUrl()
    if (!url || stopped || socket || !visible()) return
    if (!(await capabilities.supports('feed_events').catch(() => false)) || stopped || socket) return
    let ws
    try {
      ws = new globalThis.WebSocket(url)
    } catch {
      return
    }
    socket = ws
    const tried = attempts
    ws.onopen = () => {
      attempts = 0
      // Anything staked while the socket was down.
      check()
      schedule()
    }
    ws.onmessage = ({ data }) => {
      const type = typeOf(data)
      // It opened only to be told no: the pauses go on growing.
      if (type === REFUSED) attempts = tried
      else if (type !== HEARTBEAT) soon()
    }
    ws.onclose = () => {
      if (socket !== ws) return
      socket = null
      schedule()
      if (stopped || !visible()) return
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

  function onVisibility () {
    if (visible()) {
      check()
      schedule()
      connect()
    } else {
      clearTimeout(timer)
      clearTimeout(settle)
      disconnect()
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    schedule()
    connect()
  })

  onBeforeUnmount(() => {
    stopped = true
    document.removeEventListener('visibilitychange', onVisibility)
    clearTimeout(timer)
    clearTimeout(settle)
    disconnect()
  })
}

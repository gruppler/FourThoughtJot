import { KEYS } from 'src/persistence/index.js'

export const SESSION_CHANNEL = 'jot-session'
const CHANGED = 'session.changed'

const isBex = () => process.env.MODE === 'bex'
const speakerOf = (account) => account?.speaker?.speaker_id ?? null

// One channel per context: a BroadcastChannel never receives its own posts,
// so a context is not told about the changes it made itself.
let channel = null

function sessionChannel () {
  if (!channel && typeof BroadcastChannel === 'function') channel = new BroadcastChannel(SESSION_CHANNEL)
  return channel
}

/**
 * PWA only: tells the other tabs of this origin, which share the session
 * cookie, that the session changed, with `reason` (`'logout'`) and the
 * `speakerId` who left when a reason is given. Extension pages learn it from
 * `storage.onChanged` instead. Without `BroadcastChannel` it does nothing.
 */
export function announceSessionChange (reason, speakerId = null) {
  if (!isBex()) sessionChannel()?.postMessage(reason ? { type: CHANGED, reason, speakerId } : { type: CHANGED })
}

/** Closes this context's channel; the next use opens a new one. */
export function closeSessionChannel () {
  channel?.close()
  channel = null
}

/**
 * Calls `session.revalidate()` whenever another context may have changed
 * the session: on a `session.changed` message from another tab (PWA), when
 * the stored account (`KEYS.account` in `storage.local`) moves to a speaker
 * other than this context's (extension), and when the document becomes
 * visible. Each listener is added only where its API exists. Returns the
 * function that stops listening.
 *
 * A logout elsewhere calls `session.forgetLocal()` instead, which asks the
 * node nothing, so it holds when the node cannot be reached: a message with
 * `reason: 'logout'` for this context's speaker (PWA), or the removal of the
 * stored account while this context still holds one (extension). A logout
 * message for another speaker revalidates instead: messages from different
 * tabs arrive in no set order, so it may describe a session this context has
 * already left.
 */
export function revalidateOnSessionChange (session) {
  const revalidate = () => { session.revalidate() }
  const stops = []

  if (isBex()) {
    const onChanged = (globalThis.browser ?? globalThis.chrome)?.storage?.onChanged
    if (onChanged) {
      const listener = (changes, area) => {
        const change = area === 'local' ? changes[KEYS.account] : undefined
        if (!change || speakerOf(change.newValue) === speakerOf(session.account)) return
        if (change.newValue !== undefined) revalidate()
        else session.forgetLocal()
      }
      onChanged.addListener(listener)
      stops.push(() => onChanged.removeListener(listener))
    }
  } else {
    const ch = sessionChannel()
    if (ch) {
      const listener = (event) => {
        if (event.data?.type !== CHANGED) return
        if (event.data.reason === 'logout' && event.data.speakerId === speakerOf(session.account)) session.forgetLocal()
        else revalidate()
      }
      ch.addEventListener('message', listener)
      stops.push(() => ch.removeEventListener('message', listener))
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') revalidate()
  }
  document.addEventListener('visibilitychange', onVisibility)
  stops.push(() => document.removeEventListener('visibilitychange', onVisibility))

  return () => stops.forEach((stop) => stop())
}

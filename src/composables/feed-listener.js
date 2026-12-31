import { onBeforeUnmount, onMounted } from 'vue'
import { useFeedStore } from 'src/stores/feed.js'
import { ACTIVITY, CHAT, useNodeEventsStore } from 'src/stores/node-events.js'

/** How often the feed is checked while visible, without the node's feed events. */
export const POLL_MS = 30000
/** With the events, a slow check still catches anything a dropped socket missed. */
export const SAFETY_MS = 300000
// Events come in bursts (a sync brings many thoughts): one check for each burst.
const SETTLE_MS = 750

/**
 * Keeps a page told of new thoughts while it is mounted (the feed by default;
 * `onChange` for another page, such as a thread): through the node's events
 * (`stores/node-events.js`), which only say that something changed, so the
 * feed asks again with its own filters and access; else by checking every
 * `POLL_MS`. Nothing runs while the page is hidden; showing it checks at once.
 */
export function useFeedListener (onChange = null) {
  const feed = onChange ? null : useFeedStore()
  const events = useNodeEventsStore()
  let timer = null
  let settle = null
  let stopListening = null

  const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'

  function check () {
    if (!visible()) return
    if (onChange) onChange()
    else feed.checkNew()
  }

  function schedule () {
    clearTimeout(timer)
    if (!visible()) return
    timer = setTimeout(() => {
      check()
      schedule()
    }, events.connected() ? SAFETY_MS : POLL_MS)
  }

  function onEvent (type) {
    if (type === ACTIVITY || type === CHAT) return
    clearTimeout(settle)
    settle = setTimeout(check, SETTLE_MS)
  }

  // Anything staked while nothing told this page.
  function onOpen () {
    check()
    schedule()
  }

  function onVisibility () {
    if (visible()) onOpen()
    else {
      clearTimeout(timer)
      clearTimeout(settle)
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    if (events.connected()) onOpen()
    else schedule()
    stopListening = events.listen({ onEvent, onOpen, onClose: schedule })
  })

  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    stopListening?.()
    clearTimeout(timer)
    clearTimeout(settle)
  })
}

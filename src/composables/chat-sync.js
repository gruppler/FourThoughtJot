import { onBeforeUnmount, onMounted, watch } from 'vue'
import { CHAT, useNodeEventsStore } from 'src/stores/node-events.js'
import { usePageVisibility } from 'src/composables/page-visibility.js'

/** How often an open conversation is checked where nothing says that it changed. */
export const POLL_MS = 15000
/** Where the node says so, a slow check catches what was missed. */
export const SAFETY_MS = 300000

/**
 * Keeps the conversation of `chat` (`createChatStore`) as it is on its server
 * while the component is mounted and the page visible, so what is said on
 * another device shows here: when its server says that it changed (chat feature
 * `chat_events`) through `events` (`createEventsStore`, the node's by default),
 * else every `POLL_MS`. Nothing changes while `held()`, a
 * getter, is true (a message is being edited); it is checked once that ends.
 */
export function useChatSync (chat, { held = () => false, events = useNodeEventsStore() } = {}) {
  let timer = null
  let stopListening = null

  const visible = () => document.visibilityState !== 'hidden'
  const check = () => { if (visible() && !held()) chat.refresh() }

  function schedule () {
    clearTimeout(timer)
    if (!visible()) return
    timer = setTimeout(() => {
      check()
      schedule()
    }, chat.tellsChanges && events.connected() ? SAFETY_MS : POLL_MS)
  }

  function checkNow () {
    check()
    schedule()
  }

  watch(held, (now) => { if (!now) check() })
  watch(() => chat.tellsChanges, schedule)
  // What was said while this device was busy with an answer of its own.
  watch(() => chat.running, (now) => { if (!now) check() })

  usePageVisibility({ shown: checkNow, left: () => clearTimeout(timer) })
  onMounted(() => {
    checkNow()
    stopListening = events.listen({
      onEvent: (type) => { if (type === CHAT) check() },
      onOpen: checkNow,
      onClose: schedule
    })
  })
  onBeforeUnmount(() => {
    clearTimeout(timer)
    stopListening?.()
  })
}

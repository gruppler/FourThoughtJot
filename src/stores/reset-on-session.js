import { watch } from 'vue'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'

/**
 * Resets the account-scoped stores (the feed) whenever the session leaves
 * `authenticated`, the signed-in speaker changes, or the home node changes,
 * so nothing loaded for one account is shown to the next. Returns the
 * function that stops watching.
 */
export function resetOnSessionChange () {
  const session = useSessionStore()
  const feed = useFeedStore()
  const stops = [
    watch(() => session.status, (status, previous) => {
      if (previous === 'authenticated' && status !== 'authenticated') feed.reset()
    }, { flush: 'sync' }),
    watch(() => session.account?.speaker?.speaker_id, () => feed.reset(), { flush: 'sync' }),
    watch(() => session.nodeUrl, () => feed.reset(), { flush: 'sync' })
  ]
  return () => stops.forEach((stop) => stop())
}

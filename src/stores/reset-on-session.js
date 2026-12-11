import { watch } from 'vue'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'

/**
 * Resets the account-scoped stores (the feed and the open thread) whenever
 * the session leaves `authenticated`, the signed-in speaker changes, or the
 * home node changes, so nothing loaded for one account is shown to the next.
 * Returns the function that stops watching.
 */
export function resetOnSessionChange () {
  const session = useSessionStore()
  const feed = useFeedStore()
  const thread = useThreadStore()
  const reset = () => {
    feed.reset()
    thread.reset()
  }
  const stops = [
    watch(() => session.status, (status, previous) => {
      if (previous === 'authenticated' && status !== 'authenticated') reset()
    }, { flush: 'sync' }),
    watch(() => session.account?.speaker?.speaker_id, reset, { flush: 'sync' }),
    watch(() => session.nodeUrl, reset, { flush: 'sync' })
  ]
  return () => stops.forEach((stop) => stop())
}

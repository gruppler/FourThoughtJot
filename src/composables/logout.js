import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSessionStore } from 'src/stores/session.js'
import { leavingSession } from 'src/router/session-redirect.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { disablePush } from 'src/services/push.js'

/** How long logging out waits to end this browser's push subscription. */
export const PUSH_FORGET_MS = 3000

// Ends this browser's push subscription, so alerts for this speaker stop here; never fails or stalls the logout.
const forgetPush = () => Promise.race([
  disablePush((endpoint) => useRhizome().removePushSubscription(endpoint)).catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, PUSH_FORGET_MS))
])

/**
 * A single-flight logout that ends at `/login`, with `?notice=local-logout`
 * when the node could not be told; this browser's push subscription ends
 * first. `loggingOut` is true while it runs; calls
 * made meanwhile do nothing. The expiry redirect is off for its duration.
 */
export function useLogout () {
  const router = useRouter()
  const session = useSessionStore()
  const loggingOut = ref(false)

  // `logout()` reports a logout request that failed for any reason in
  // `lastError`; after an `auth` failure the node session is already gone.
  async function logout () {
    if (loggingOut.value) return
    loggingOut.value = true
    try {
      await leavingSession(async () => {
        await forgetPush()
        await session.logout()
        const kind = session.lastError?.kind
        const query = kind && kind !== 'auth' ? { notice: 'local-logout' } : {}
        await router.replace({ path: '/login', query })
      })
    } finally {
      loggingOut.value = false
    }
  }

  return { loggingOut, logout }
}

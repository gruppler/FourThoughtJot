import { watch } from 'vue'

let leaving = 0

/**
 * Runs `fn`, an intended end of the session that does its own navigation
 * (such as a logout), with the expiry redirect off. Resolves what `fn` does.
 */
export async function leavingSession (fn) {
  leaving++
  try {
    return await fn()
  } finally {
    leaving--
  }
}

/**
 * Sends the user to `/login?next=<current route>` when an established session
 * ends (`authenticated` → `anonymous`) while a `meta.auth` route is shown,
 * unless it ended inside `leavingSession()`. Returns the function that stops
 * watching.
 */
export function watchSessionExpiry (router, session) {
  return watch(() => session.status, (status, previous) => {
    const current = router.currentRoute.value
    if (leaving === 0 && previous === 'authenticated' && status === 'anonymous' && current.meta.auth) {
      router.replace({ path: '/login', query: { next: current.fullPath } })
    }
  })
}

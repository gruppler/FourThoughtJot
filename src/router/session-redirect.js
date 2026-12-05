import { watch } from 'vue'

/**
 * Sends the user to `/login?next=<current route>` when an established session
 * ends (`authenticated` → `anonymous`) while a `meta.auth` route is shown.
 * Returns the function that stops watching.
 */
export function watchSessionExpiry (router, session) {
  return watch(() => session.status, (status, previous) => {
    const current = router.currentRoute.value
    if (previous === 'authenticated' && status === 'anonymous' && current.meta.auth) {
      router.replace({ path: '/login', query: { next: current.fullPath } })
    }
  })
}

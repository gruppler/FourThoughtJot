import { route } from 'quasar/wrappers'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import routes from './routes'
import { useSessionStore } from 'src/stores/session.js'

/**
 * Waits for the session to be known, then sends an anonymous visitor of a
 * `meta.auth` route to `/login`, with the requested route as `next`.
 */
export async function authGuard (to) {
  const session = useSessionStore()
  await session.init()
  if (to.meta.auth && session.status === 'anonymous') {
    return { path: '/login', query: { next: to.fullPath } }
  }
  return true
}

/** Hash history in the extension, whose pages are files; history mode elsewhere. */
export default route(function () {
  const createHistory = process.env.MODE === 'bex' ? createWebHashHistory : createWebHistory
  const router = createRouter({
    scrollBehavior: () => ({ left: 0, top: 0 }),
    routes,
    history: createHistory(process.env.VUE_ROUTER_BASE)
  })
  router.beforeEach(authGuard)
  return router
})

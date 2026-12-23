import { route } from 'quasar/wrappers'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import routes from './routes'
import { useSessionStore } from 'src/stores/session.js'
import { useModulesStore } from 'src/stores/modules.js'
import { feedScrollBehavior } from 'src/composables/feed-scroll.js'
import { COMPOSE_PATH } from 'src/composables/compose-dialog.js'

/**
 * Waits for the session to be known, then sends an anonymous visitor of a
 * `meta.auth` route to `/login`, with the requested route as `next`, and an
 * account without the node's agent from a `meta.chat` route, or one that
 * is not an administrator from a `meta.admin` route, to the feed. So goes
 * one the node offers no such app from that module's (`meta.module`) routes.
 */
export async function authGuard (to) {
  const session = useSessionStore()
  await session.init()
  if (to.meta.auth && session.status === 'anonymous') {
    return { path: '/login', query: { next: to.fullPath } }
  }
  if (to.meta.chat && session.status === 'authenticated' && !session.canChat) return { path: '/' }
  if (to.meta.admin && session.status === 'authenticated' && !session.isAdmin) return { path: '/' }
  if (to.meta.module && session.status === 'authenticated' && !(await useModulesStore().supports(to.meta.module))) return { path: '/' }
  return true
}

/** Hash history in the extension, whose pages are files; history mode elsewhere. */
export default route(function () {
  const createHistory = process.env.MODE === 'bex' ? createWebHashHistory : createWebHistory
  const router = createRouter({
    scrollBehavior: feedScrollBehavior(['/', COMPOSE_PATH]),
    routes,
    history: createHistory(process.env.VUE_ROUTER_BASE)
  })
  router.beforeEach(authGuard)
  return router
})

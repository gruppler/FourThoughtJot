import { computed, getCurrentInstance, inject, ref } from 'vue'
import { routerKey, routeLocationKey } from 'vue-router'

/** The hash that marks the dialog `name` open on its own, such as `#review`. */
export const dialogHash = (name) => `#${encodeURIComponent(name)}`

/** The dialogs open in `hash`, outermost first: `#compose/reset` is reset over compose. */
const stackOf = (hash) => String(hash || '').replace(/^#/, '').split('/').filter(Boolean)
const hashOf = (stack) => (stack.length ? `#${stack.join('/')}` : '')

/**
 * A dialog's open state kept in the route's hash, so each open is a history
 * entry and browser Back closes it. Dialogs opened over one another nest:
 * the hash lists them outermost first (`#compose/reset`). Opening pushes the
 * current route with the dialog added; closing it also closes the ones over
 * it, going back when the entry before is the same route without them, and
 * otherwise (a reload, a link) replacing it with that route. The path and
 * query are left alone, so the page neither reloads nor scrolls.
 *
 * Without a router (a component mounted on its own) the state is a plain ref.
 * `name` may be a function, for a dialog per item.
 */
export function useRouteDialog (name) {
  const router = getCurrentInstance() ? inject(routerKey, null) : null
  const route = getCurrentInstance() ? inject(routeLocationKey, null) : null
  const key = () => encodeURIComponent(typeof name === 'function' ? name() : name)

  if (!router || !route) {
    const local = ref(false)
    return { open: computed(() => local.value), setOpen: (value) => { local.value = Boolean(value) } }
  }

  const open = computed(() => stackOf(route.hash).includes(key()))
  // A Back under way: a second close waits on it rather than going back twice.
  let closing = null

  /**
   * Resolves once the route has the dialog's state, so a navigation that
   * follows a close (such as a new filter) is not undone by its Back.
   */
  function setOpen (value) {
    const stack = stackOf(route.hash)
    const at = stack.indexOf(key())
    if (value) {
      if (at < 0) return router.push({ path: route.path, query: route.query, hash: hashOf([...stack, key()]) })
      return
    }
    if (closing) return closing
    if (at < 0) return
    const hash = hashOf(stack.slice(0, at))
    // Back over the entry that opened it, when the one before is this page without it.
    const without = router.resolve({ path: route.path, query: route.query, hash }).fullPath
    if (at === stack.length - 1 && router.options.history.state?.back === without) {
      closing = new Promise((resolve) => {
        const stop = router.afterEach(() => {
          stop()
          closing = null
          resolve()
        })
      })
      router.back()
      return closing
    }
    return router.replace({ path: route.path, query: route.query, hash })
  }

  return { open, setOpen }
}

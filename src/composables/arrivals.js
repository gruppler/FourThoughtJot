import { watch } from 'vue'
import { growIn } from 'src/utils/height-transition.js'

/**
 * The ids in `now` that were not in `before`, as strings, when both are the
 * same idle list: `{ key, ids, busy }`, where `key` names the list (a thread's
 * root, the feed's filters) and `busy` is true while it loads. A first
 * showing, a load, another list, or a list that was empty has no arrivals,
 * so only thoughts that appear while someone is looking count.
 */
export function arrivalsBetween (before, now) {
  const arrived = new Set()
  if (!before || before.busy || now.busy || before.key !== now.key || !before.ids.length) return arrived
  const shown = new Set(before.ids.map(String))
  for (const id of now.ids.map(String)) if (!shown.has(id)) arrived.add(id)
  return arrived
}

/**
 * Grows in the thoughts that arrive in a list while it is on screen. `source`
 * gives the list's `{ key, ids, busy }`; `attribute` is the attribute holding
 * an id on each rendered thought. `enter` is a `<transition-group>` enter
 * hook: an element grows in when its own id arrived, or, for a new group such
 * as a first reply's level, when an element inside it holds one. Anything
 * else appears at once. The watch runs before rendering, so the arrivals are
 * known when the elements enter.
 *
 * With `throughLoads`, a load of the list already shown, such as a thread
 * read again on coming back to it while its cards stay up, also grows in what
 * it adds: the ids are compared with the list as it last stood idle, from
 * when this was set up on. Leave it off where a load adds a page, as the feed's
 * Load more does.
 */
export function useArrivals (source, attribute, { throughLoads = false } = {}) {
  let arrived = new Set()
  const initial = source()
  let idle = initial.busy ? undefined : initial
  // The getter returns a new object each time, so any change to what it reads runs this.
  watch(source, (now, before) => {
    if (!throughLoads) {
      arrived = arrivalsBetween(before, now)
      return
    }
    if (now.busy) {
      arrived = new Set()
      return
    }
    arrived = arrivalsBetween(idle, now)
    idle = now
  })

  function enter (el, done) {
    const ids = [el.getAttribute?.(attribute), ...[...(el.querySelectorAll?.(`[${attribute}]`) ?? [])].map((node) => node.getAttribute(attribute))]
    if (ids.some((id) => id != null && arrived.has(id))) return growIn(el, done)
    done()
  }

  return { enter }
}

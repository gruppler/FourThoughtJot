import { nextTick, watch } from 'vue'
import { useThreadStore } from 'stores/thread'
import { anchorOf, barBottom, scrollFor } from 'src/utils/scroll-anchor.js'
import { storePlace, storedPlace } from 'src/utils/places.js'

/** How long a return waits for its thread before falling back on the browser's position. */
export const RESTORE_WAIT_MS = 5000

// Each thread route's place, by thought: `{ ids, offset }`.
const places = new Map()
const keyOf = (location) => location.fullPath.split('#')[0]
const nodes = () => [...document.querySelectorAll('[data-node-id]')]
const idOf = (el) => el.dataset.nodeId
const viewTop = () => barBottom(document.querySelector('[data-test="thread-bar"]'))

/** Keeps the place in the thread shown, as `from` leaves it for another thread or page. */
export function saveThreadPlace (from) {
  const place = window.scrollY < 1 ? null : anchorOf(nodes(), viewTop(), idOf)
  if (place) places.set(keyOf(from), place)
  else places.delete(keyOf(from))
  // Kept through a refresh, too.
  storePlace('thread', keyOf(from), place)
}

/** Forgets every thread's place (a session ending). */
export function forgetThreadPlaces () {
  places.clear()
  returnedTo = null
}

export const isThreadPath = (path) => path.startsWith('/t/')

// The thread route last come back to (Back or Forward), which keeps its own place.
let returnedTo = null
/** Whether `location` was come back to, rather than opened: asked once. */
export function cameBack (location) {
  const back = returnedTo === keyOf(location)
  returnedTo = null
  return back
}

// Settles once the thread of `to` is shown (or has failed), or after the wait.
function shown (to) {
  const thread = useThreadStore()
  const ready = () => !thread.loading && (thread.error || (thread.focusId !== null && String(thread.askedId) === String(to.params.id)))
  if (ready()) return Promise.resolve()
  return new Promise((resolve) => {
    let stop = () => {}
    const timer = setTimeout(() => { stop(); resolve() }, RESTORE_WAIT_MS)
    stop = watch(ready, (done) => {
      if (!done) return
      clearTimeout(timer)
      stop()
      resolve()
    })
  })
}

/**
 * The scroll for coming back (Back or Forward) to a thread: once its
 * thoughts are shown, the place it was left at, by thought; otherwise the
 * browser's saved position. Without a saved place, the top.
 */
export async function threadReturn (to, savedPosition) {
  returnedTo = keyOf(to)
  const place = places.get(keyOf(to)) ?? storedPlace('thread', keyOf(to))
  if (!place) return savedPosition ?? { left: 0, top: 0 }
  await shown(to)
  await nextTick()
  const top = scrollFor(place, nodes(), viewTop(), idOf)
  return top === null ? savedPosition : { left: 0, top: Math.max(0, top) }
}

import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isThreadPath } from './thread-scroll.js'

/** This tab's threads, by their place in its history, and the section each was opened from. */
const KEY = 'jot:thread-sections'
const MAX_KEPT = 50

const position = () => globalThis.history?.state?.position ?? null

function read () {
  try {
    return JSON.parse(globalThis.sessionStorage?.getItem(KEY) ?? 'null') ?? {}
  } catch {
    return {}
  }
}

function keep (at, section) {
  if (at === null) return
  try {
    const kept = Object.entries({ ...read(), [at]: section }).sort(([a], [b]) => a - b).slice(-MAX_KEPT)
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {}
}

/** Whether `path` is the page `to` or one below it. The feed, `/`, has only the composer's address. */
export const isWithin = (path, to) => (to === '/' ? path === '/' || path === '/compose' : path === to || path.startsWith(`${to}/`))

/**
 * The entry of the navigation the open page belongs to, as a ref of its `to`,
 * or null. A thread has no section of its own: it belongs to the one it was
 * opened from, of those with `threads`, and otherwise to the feed. Back,
 * Forward, and a reload find the same one again.
 */
export function useNavSection (nav) {
  const route = useRoute()
  const router = useRouter()
  const owning = (path) => nav.value.find(({ to }) => isWithin(path, to))?.to ?? null

  let at = position()
  const opener = ref(isThreadPath(route.path) ? read()[at] ?? '/' : '/')

  const stop = router.afterEach((to, from, failure) => {
    if (failure) return
    const now = position()
    const step = now === null || at === null ? 1 : now - at
    at = now
    if (!isThreadPath(to.path)) return
    // One step on is a link followed. A longer way, or back, is to a thread already placed.
    if (step === 1) opener.value = owning(from.path) ?? (isThreadPath(from.path) ? opener.value : '/')
    else if (step !== 0) opener.value = read()[now] ?? '/'
    keep(now, opener.value)
  })

  const section = computed(() => {
    if (!isThreadPath(route.path)) return owning(route.path)
    return nav.value.find(({ to, threads }) => threads && to === opener.value)?.to ?? '/'
  })
  return { section, stop }
}

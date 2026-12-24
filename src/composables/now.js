import { onScopeDispose, readonly, ref } from 'vue'

/** How often relative times are brought up to date. */
export const NOW_REFRESH_MS = 15_000

const now = ref(Date.now())
let users = 0
let timer = null

const tick = () => {
  now.value = Date.now()
}
// Browsers slow a hidden page's timers, so it catches up when it is shown again.
const onVisibility = () => {
  if (!document.hidden) tick()
}

/**
 * The current time in milliseconds, as a ref that moves every
 * `NOW_REFRESH_MS`, for relative times that stay right while they are shown.
 * Every user shares one timer, which stops with the last of them.
 */
export function useNow () {
  if (users++ === 0) {
    tick()
    timer = setInterval(tick, NOW_REFRESH_MS)
    document.addEventListener('visibilitychange', onVisibility)
  }
  onScopeDispose(() => {
    if (--users > 0) return
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  })
  return readonly(now)
}

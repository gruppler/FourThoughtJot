import { onBeforeUnmount, onMounted } from 'vue'

/**
 * Calls `left` when the page is no longer looked at (another tab or app, a
 * locked phone, closed) or the component goes, and `shown` when the page is
 * looked at again.
 */
export function usePageVisibility ({ shown = () => {}, left = () => {} }) {
  const onVisibility = () => (document.visibilityState === 'visible' ? shown() : left())
  onMounted(() => document.addEventListener('visibilitychange', onVisibility))
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    left()
  })
}

import { onBeforeUnmount, watch } from 'vue'
import { holdUpdate } from 'src/services/app-update.js'

let next = 0

/** Keeps a new version of Jot from loading while `check()` is truthy: something typed here would be lost. */
export function useHold (check) {
  const key = `health-${++next}`
  watch(() => Boolean(check()), (on) => holdUpdate(key, on), { immediate: true })
  onBeforeUnmount(() => holdUpdate(key, false))
}

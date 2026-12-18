import { onBeforeUnmount, ref } from 'vue'

/** How long a success message stays before it clears. */
export const STATUS_MS = 4000

/**
 * How an admin action came out, for the page to show. `run` marks `busy`
 * with what is under way, then says whether it worked; a success message
 * clears itself, a failure stays until the next action so it is not missed.
 */
export function useAdminAction () {
  const status = ref(null)
  const busy = ref(null)
  let timer = null

  function say (text, error = false) {
    clearTimeout(timer)
    status.value = { text, error }
    if (!error) timer = setTimeout(() => { status.value = null }, STATUS_MS)
  }

  async function run (what, fn, { done, failed }) {
    busy.value = what
    try {
      const result = await fn()
      if (done) say(done)
      return result
    } catch (err) {
      say(err?.message || failed, true)
      return undefined
    } finally {
      busy.value = null
    }
  }

  onBeforeUnmount(() => clearTimeout(timer))

  return { status, busy, say, run }
}

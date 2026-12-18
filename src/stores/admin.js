import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { pendingCount } from 'src/utils/approvals.js'

/**
 * What waits on an administrator, for the badges beside the admin pages:
 * pairing `requests`, held `approvals`, and whether an update is ready. A
 * read the node cannot answer leaves its count at nothing.
 */
export const useAdminStore = defineStore('admin', () => {
  const requests = ref(0)
  const approvals = ref(0)
  const updateReady = ref(false)
  // A read that began before a reset must not fill in the next account's counts.
  let epoch = 0

  async function refresh () {
    const started = epoch
    const rhizome = useRhizome()
    const [pairs, exchanges, update] = await Promise.allSettled([
      rhizome.pairRequests(),
      rhizome.exchanges(),
      rhizome.updateStatus()
    ])
    if (started !== epoch) return
    requests.value = pairs.status === 'fulfilled' ? (pairs.value?.incoming?.length ?? 0) : 0
    approvals.value = exchanges.status === 'fulfilled' ? pendingCount(exchanges.value) : 0
    updateReady.value = update.status === 'fulfilled' && update.value?.update_available === true
  }

  function reset () {
    epoch++
    requests.value = 0
    approvals.value = 0
    updateReady.value = false
  }

  return { requests, approvals, updateReady, refresh, reset }
})

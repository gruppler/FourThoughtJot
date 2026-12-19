import { ref, watch } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'

/** How many referring thoughts are shown. */
export const CITED_BY_LIMIT = 50

/**
 * The thoughts on this node that refer to another, newest first, from the
 * listing's `reference_id` filter, leaving out votes and the thought itself.
 * `source` gives `{ id, peer, version }`: a peer's thought is found by its
 * portable stake id, as this node's thoughts refer to it, and a change to
 * `version` (such as the thread's size) asks again. A
 * newer question drops the answer to an older one; a failure lists none.
 */
export function useCitedBy (source) {
  const entries = ref([])
  let asked = 0

  async function load ({ id }) {
    const started = ++asked
    if (id == null) {
      entries.value = []
      return
    }
    try {
      const { entries: found } = await useRhizome().list({ reference_id: id, limit: CITED_BY_LIMIT })
      if (started !== asked) return
      entries.value = (found ?? []).filter((entry) => entry.assessment_of == null && String(entry.id) !== String(id))
    } catch {
      if (started === asked) entries.value = []
    }
  }

  watch(() => {
    const { id, peer, version } = source()
    return `${peer ?? ''}:${id ?? ''}:${version ?? ''}`
  }, () => load(source()), { immediate: true })

  return { entries }
}

import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRhizome } from 'src/services/rhizome/index.js'
import { parseReference } from 'src/services/rhizome/stake.js'
import { useSessionStore } from 'src/stores/session.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'

/** How many thoughts a search shows. */
export const SEARCH_LIMIT = 6

/**
 * A search for a thought to refer to, as the chat and the composer both
 * offer: a thought's id or link reads that thought, and words find thoughts
 * on this node: by meaning where the node offers it (`semantic_search`),
 * else, or when that fails, those containing the words. Votes (entries
 * assessing another) are left out, having no thought of their own to refer to. `query` is what was typed; `results` the
 * thoughts found, leaving out those `taken(entry)` says are referred to
 * already; `searching` and `failed` say how it went. A newer query drops the
 * answer to an older one. `clear()` empties it.
 */
export function useThoughtSearch ({ taken = () => false, extra = () => 0 } = {}) {
  const { t } = useI18n()
  const session = useSessionStore()
  const query = ref('')
  const results = ref([])
  const searching = ref(false)
  const failed = ref('')
  let asked = 0

  // The node's ranking by meaning, or null where it has none or cannot answer.
  async function byMeaning (text) {
    if (!(await useCapabilitiesStore().supports('semantic_search'))) return null
    try {
      const { entries } = await useRhizome().search(text, { limit: SEARCH_LIMIT + extra() })
      return (entries ?? []).filter((entry) => entry.assessment_of == null)
    } catch {
      return null
    }
  }

  async function search (text) {
    const started = ++asked
    failed.value = ''
    const value = String(text ?? '').trim()
    if (!value) {
      results.value = []
      searching.value = false
      return
    }
    searching.value = true
    try {
      const id = parseReference(value, session.nodeUrl)
      let found
      if (id !== null) {
        const { entry } = await useRhizome().reference(id)
        found = entry ? [entry] : []
      } else {
        found = await byMeaning(value)
        if (found === null) {
          // Ask for enough that votes, and those referred to already, still leave a full list.
          const { entries } = await useRhizome().list({ q: value, limit: SEARCH_LIMIT * 3 + extra() })
          found = (entries ?? []).filter((entry) => entry.assessment_of == null)
        }
      }
      if (started !== asked) return
      results.value = found.filter((entry) => !taken(entry)).slice(0, SEARCH_LIMIT)
    } catch (err) {
      if (started !== asked) return
      results.value = []
      failed.value = err?.kind === 'notFound' ? t('No thoughts found') : err?.message || t('No thoughts found')
    } finally {
      if (started === asked) searching.value = false
    }
  }
  watch(query, (value) => search(value ?? ''))

  function clear () {
    asked++
    query.value = ''
    results.value = []
    searching.value = false
    failed.value = ''
  }

  return { query, results, searching, failed, clear }
}

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'

/**
 * What the home node offers beyond the base API, from
 * `/api/fourthought/capabilities`, read once per session. A node without that
 * endpoint offers nothing extra; a failed read is not kept, so the next
 * `load()` asks again. `has(name)` is false until it is known.
 */
export const useCapabilitiesStore = defineStore('capabilities', () => {
  const features = ref(null)
  let loading = null
  let epoch = 0

  function load () {
    if (features.value) return Promise.resolve(features.value)
    if (!loading) {
      const started = epoch
      loading = useRhizome().capabilities()
        .then((data) => (Array.isArray(data?.features) ? data.features : []))
        .catch((err) => {
          if (err?.kind === 'notFound') return []
          return null
        })
        .then((list) => {
          if (started !== epoch) return []
          loading = null
          if (list) features.value = new Set(list)
          return features.value ?? new Set()
        })
    }
    return loading
  }

  /** Resolves whether the node offers `name`. */
  const supports = async (name) => (await load()).has(name)
  const has = (name) => Boolean(features.value?.has(name))

  function reset () {
    epoch++
    features.value = null
    loading = null
  }

  return { features, load, supports, has, reset }
})

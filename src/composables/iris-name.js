import { computed, reactive } from 'vue'
import { useSessionStore } from 'stores/session'
import { forgetManifests, nodeManifest } from 'src/utils/node-id.js'

export const DEFAULT_IRIS_NAME = 'Iris'

// The name each node gives its agent, as its manifest's `iris_name` says.
const names = reactive({})
const asked = new Set()
let generation = 0

/** Forgets the names read so far, for tests. */
export function forgetIrisNames () {
  generation++
  forgetManifests()
  asked.clear()
  for (const url of Object.keys(names)) delete names[url]
}

/**
 * The name the signed-in speaker's node gives its agent (Rhizome's
 * `iris_name`), as a computed ref: "Iris" until the manifest is read, or
 * when the node names none.
 */
export function useIrisName () {
  const session = useSessionStore()
  return computed(() => {
    const url = session.nodeUrl
    if (!url) return DEFAULT_IRIS_NAME
    if (!asked.has(url)) {
      asked.add(url)
      const started = generation
      nodeManifest(url).then(
        (m) => { if (started === generation && typeof m?.iris_name === 'string' && m.iris_name.trim()) names[url] = m.iris_name.trim() },
        () => asked.delete(url)
      )
    }
    return names[url] ?? DEFAULT_IRIS_NAME
  })
}

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { ownNodeId } from 'src/utils/node-id.js'
import { distinctNames } from 'src/utils/speaker-name.js'

/** How long a read list of speakers is used before it is read again. */
export const SPEAKERS_TTL_MS = 60_000

/**
 * The speakers a thought can mention: this node's and its peers' (Rhizome's
 * accessible speakers, which leave out the signed-in speaker), as
 * `{ key, node_id, speaker_id, name, nodeName, local }`, this node's first.
 * `load()` reads them at most once a minute; a failed read is not kept.
 */
export const useMentionableStore = defineStore('mentionable', () => {
  const speakers = ref([])
  const nodeId = ref(null)
  const loaded = ref(false)
  let loading = null
  let readAt = 0
  let epoch = 0

  function load () {
    if (loading) return loading
    if (loaded.value && Date.now() - readAt < SPEAKERS_TTL_MS) return Promise.resolve()
    const started = epoch
    loading = Promise.all([useRhizome().accessibleSpeakers(), ownNodeId(useSessionStore().nodeUrl).catch(() => null)])
      .then(([data, own]) => {
        if (started !== epoch) return
        nodeId.value = own
        const names = new Map((data?.nodes ?? []).map((n) => [n.node_id, n.name]))
        const seen = new Set()
        const found = (data?.speakers ?? []).flatMap((s) => {
          const node = s.source_node_id || s.serving_node_id
          const name = (s.local_username || s.username || '').trim()
          if (!node || !s.source_id || !name) return []
          const key = `${node}\n${s.source_id}`
          if (seen.has(key)) return []
          seen.add(key)
          const local = node === own
          return [{ key, node_id: node, speaker_id: s.source_id, name, nodeName: local ? '' : s.node_name || names.get(node) || node, local }]
        })
        const shown = distinctNames(found.map((s) => ({ name: s.name, node: s.node_id })))
        speakers.value = found.map((s, i) => ({ ...s, name: shown[i] })).sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name))
        loaded.value = true
        readAt = Date.now()
      })
      .finally(() => {
        if (started === epoch) loading = null
      })
    return loading
  }

  /** Up to `limit` speakers whose name starts with `query` (any case), then those that contain it. */
  function matching (query, limit = 8) {
    const q = String(query ?? '').toLowerCase()
    const starts = speakers.value.filter((s) => s.name.toLowerCase().startsWith(q))
    const contains = q ? speakers.value.filter((s) => !s.name.toLowerCase().startsWith(q) && s.name.toLowerCase().includes(q)) : []
    return [...starts, ...contains].slice(0, limit)
  }

  function reset () {
    epoch++
    loading = null
    readAt = 0
    speakers.value = []
    nodeId.value = null
    loaded.value = false
  }

  return { speakers, nodeId, loaded, load, matching, reset }
})

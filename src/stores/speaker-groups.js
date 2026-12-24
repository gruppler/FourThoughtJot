import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { ownNodeId } from 'src/utils/node-id.js'
import { distinctNames } from 'src/utils/speaker-name.js'

/** A member's key, as Rhizome saves it: `speaker:{node_id}:{speaker_id}`. */
export const memberKey = (nodeId, speakerId) => `speaker:${nodeId}:${speakerId}`

/** A new group id, as Rhizome makes them: `group:` and four random hex words. */
export function newGroupId () {
  const words = crypto.getRandomValues(new Uint32Array(4))
  return 'group:' + Array.from(words, (w) => w.toString(16)).join('-')
}

/**
 * The account's saved speaker groups (`/api/account/speaker-groups`), shared
 * with Rhizome: each `{ id, name, speakers }` lists member keys. `choices`
 * are the speakers a group may hold, read when the group dialog opens.
 *
 * Jot's feed lists this node's thoughts, so a group filters it by its
 * members on this node (`selectors`); members on peers are kept in the group
 * for Rhizome, which also searches peers, but not shown here.
 */
export const useSpeakerGroupsStore = defineStore('speakerGroups', () => {
  const groups = ref([])
  const loaded = ref(false)
  const nodeId = ref(null)
  const choices = ref([])
  let loading = null
  let epoch = 0

  /** Reads the groups and this node's id, once; `force` reads again. */
  function load ({ force = false } = {}) {
    if (loading && !force) return loading
    const started = epoch
    loading = Promise.all([useRhizome().speakerGroups(), ownNodeId(useSessionStore().nodeUrl).catch(() => null)])
      .then(([data, id]) => {
        if (started !== epoch) return
        groups.value = Array.isArray(data?.groups) ? data.groups : []
        nodeId.value = id
        loaded.value = true
      })
      .catch((err) => {
        if (started === epoch) loading = null
        throw err
      })
    return loading
  }

  const byId = (id) => groups.value.find((g) => g.id === id) ?? null

  /** The feed's `speakers` selectors for a group: its members on this node. */
  function selectors (id) {
    const group = byId(id)
    if (!group || !nodeId.value) return []
    const prefix = memberKey(nodeId.value, '')
    return group.speakers.filter((key) => key.startsWith(prefix)).map((key) => ({ speaker_id: key.slice(prefix.length) }))
  }

  /** Reads the speakers a group may hold, each with its member `key` and a `label`. */
  async function loadChoices () {
    const started = epoch
    const data = await useRhizome().speakerGroupChoices()
    if (started !== epoch) return
    const seen = new Set()
    const found = (data?.speakers ?? []).flatMap((s) => {
      const node = s.source_node_id || s.serving_node_id
      const id = s.source_id
      if (!node || !id) return []
      const key = memberKey(node, id)
      if (seen.has(key)) return []
      seen.add(key)
      return [{ key, name: s.local_username || s.username || id, node, nodeName: s.node_name || node }]
    })
    const shown = distinctNames(found)
    choices.value = found.map(({ key, node, nodeName }, i) => {
      const local = node === nodeId.value
      return { key, label: local ? `@${shown[i]}` : `@${shown[i]} · ${nodeName}`, local }
    })
  }

  /** Saves a group (`id` new or kept) and takes the node's list back. */
  async function save (group) {
    const data = await useRhizome().saveSpeakerGroup(group)
    groups.value = data?.groups ?? groups.value
    return byId(group.id)
  }

  async function remove (id) {
    const data = await useRhizome().saveSpeakerGroup({ id, deleted: true })
    groups.value = data?.groups ?? groups.value.filter((g) => g.id !== id)
  }

  function reset () {
    epoch++
    loading = null
    groups.value = []
    choices.value = []
    nodeId.value = null
    loaded.value = false
  }

  const names = computed(() => new Set(groups.value.map((g) => g.name.trim().toLowerCase())))

  return { groups, loaded, nodeId, choices, names, load, byId, selectors, loadChoices, save, remove, reset }
})

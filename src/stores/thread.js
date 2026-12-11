import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { clamp } from 'src/services/rhizome/stake.js'
import { useSessionStore } from 'src/stores/session.js'
import { isQueueable, useOutboxStore } from 'src/stores/outbox.js'

const key = (id) => String(id)

const compare = (x, y) => (x < y ? -1 : x > y ? 1 : 0)

const byTimeThenId = (a, b) =>
  compare(String(a.entry.timestamp), String(b.entry.timestamp)) || compare(key(a.entry.id), key(b.entry.id))

/**
 * The reply tree of `nodes`, as `[{ entry, children }]`. A node whose
 * `reply_to` is empty, itself, or not among `nodes` is a root. Siblings are
 * sorted by `timestamp` ascending, then by `String(id)`. Ids may be numbers or
 * strings and match by their string form.
 */
export function buildTree (nodes) {
  const items = new Map(nodes.map((entry) => [key(entry.id), { entry, children: [] }]))
  const roots = []
  for (const item of items.values()) {
    const parent = item.entry.reply_to == null ? null : items.get(key(item.entry.reply_to))
    if (parent && parent !== item) parent.children.push(item)
    else roots.push(item)
  }
  const sort = (list) => {
    list.sort(byTimeThenId)
    for (const item of list) sort(item.children)
    return list
  }
  return sort(roots)
}

/**
 * The open thread: its nodes keyed by `String(id)`, their reply tree, the
 * vote summaries asked for (`{ original, aggregate, iris, mine?, pending?,
 * queued? }`), and referenced thoughts (`{ entry }` or `{ unavailable: true }`),
 * each fetched once. In a peer's thread (`peerId` set) every request carries
 * `peer_id`, and nodes are marked `remote` with that `peer_id`.
 *
 * Only the latest `open()` applies. `auth` errors expire the session; other
 * failures land in `error` as `{ kind, message }`, a missing thought as
 * `'Thought not found'`. `reset()` forgets everything and drops every answer
 * still out.
 */
export const useThreadStore = defineStore('thread', () => {
  const rootId = ref(null)
  const focusId = ref(null)
  const peerId = ref(null)
  const loading = ref(false)
  const nodes = ref({})
  const votes = ref({})
  const references = ref({})
  const error = ref(null)

  const tree = computed(() => buildTree(Object.values(nodes.value)))

  // `generation` supersedes the answers of an earlier `open()`; `epoch`, bumped
  // by `reset()` only, also drops votes sent under the previous session.
  let generation = 0
  let epoch = 0
  // Reference ids asked for in this thread, answered or not.
  let requested = new Set()

  const peer = () => peerId.value ?? undefined

  function fail (err) {
    if (err.kind === 'auth') useSessionStore().expire()
    else error.value = { kind: err.kind, message: err.message }
  }

  const mark = (entry) => (peerId.value ? { ...entry, remote: true, peer_id: peerId.value } : entry)

  async function fetchVotes (id, valid) {
    try {
      const data = await useRhizome().votes(id, peer())
      if (!valid()) return
      votes.value[key(id)] = { ...votes.value[key(id)], original: data.original, aggregate: data.aggregate ?? null, iris: data.iris ?? null }
    } catch (err) {
      if (valid()) fail(err)
    }
  }

  function fetchReferences (entries, valid) {
    const wanted = entries.flatMap((entry) => entry.references ?? []).filter((id) => {
      if (requested.has(key(id))) return false
      requested.add(key(id))
      return true
    })
    return Promise.all(wanted.map(async (id) => {
      let result
      try {
        result = { entry: (await useRhizome().reference(id, peer())).entry }
      } catch (err) {
        if (valid() && err.kind === 'auth') useSessionStore().expire()
        result = { unavailable: true }
      }
      if (valid()) references.value[key(id)] = result
    }))
  }

  /** Loads the thread of `id`, then the focus votes and the references. Never rejects. */
  async function open (id, peer_id = null) {
    const started = ++generation
    const valid = () => started === generation
    peerId.value = peer_id || null
    loading.value = true
    error.value = null
    try {
      const data = await useRhizome().thread(id, peer())
      if (!valid()) return
      nodes.value = Object.fromEntries(data.nodes.map((entry) => [key(entry.id), mark(entry)]))
      rootId.value = data.root.id
      focusId.value = data.focus_id
      votes.value = {}
      references.value = {}
      requested = new Set()
      loading.value = false
      await Promise.all([fetchVotes(data.focus_id, valid), fetchReferences(data.nodes, valid)])
    } catch (err) {
      if (!valid()) return
      nodes.value = {}
      if (err.kind === 'notFound') error.value = { kind: 'notFound', message: 'Thought not found' }
      else fail(err)
    } finally {
      if (valid()) loading.value = false
    }
  }

  /** Refreshes the vote summary of `id`, keeping my vote state. Never rejects. */
  function loadVotes (id) {
    const started = epoch
    return fetchVotes(id, () => started === epoch)
  }

  /** Adds `entry` (a reply staked from this thread) and loads its references. */
  function insert (entry) {
    nodes.value[key(entry.id)] = mark(entry)
    const started = epoch
    return fetchReferences([entry], () => started === epoch)
  }

  /**
   * Votes on `id`. My vote shows at once. The aggregate is never recomputed
   * here: Rhizome counts each speaker's latest vote and does not report mine,
   * so a local recompute would count me twice. It comes from `/votes` after
   * the vote lands. One vote per thought is in flight at a time.
   */
  async function castVote (id, verity, valence) {
    const k = key(id)
    if (votes.value[k]?.pending) return
    const node = nodes.value[k]
    const target = node?.id ?? id
    const mine = {
      verity: node?.type === 'question' ? 0.5 : clamp(verity, 0, 1, 0.5),
      valence: clamp(valence, -1, 1, 0)
    }
    const previous = votes.value[k] ?? { original: null, aggregate: null, iris: null }
    votes.value[k] = { ...previous, mine, pending: true, queued: false }
    const payload = { id: target, ...mine, ...(peerId.value ? { peer_id: peerId.value } : {}) }
    // The outbox follows the account (`epoch`); what is shown follows the thread too.
    const startedEpoch = epoch
    const startedGeneration = generation
    const sameAccount = () => startedEpoch === epoch
    const shown = () => sameAccount() && startedGeneration === generation
    try {
      await useRhizome().vote(payload)
      if (!sameAccount()) return
      if (shown()) votes.value[k].pending = false
      await useOutboxStore().dropQueuedVotes(target, payload.peer_id ?? null)
      if (shown()) await loadVotes(target)
    } catch (err) {
      if (!sameAccount()) return
      if (isQueueable(err)) {
        try {
          await useOutboxStore().enqueue('vote', payload)
          if (shown()) votes.value[k] = { ...votes.value[k], pending: false, queued: true }
          return
        } catch (queueErr) {
          err = { kind: 'network', message: queueErr.message }
        }
      }
      if (!shown()) return
      votes.value[k] = { ...previous, pending: false }
      fail(err)
    }
  }

  /** Restores the initial state and drops every answer still out. */
  function reset () {
    generation++
    epoch++
    rootId.value = null
    focusId.value = null
    peerId.value = null
    loading.value = false
    nodes.value = {}
    votes.value = {}
    references.value = {}
    requested = new Set()
    error.value = null
  }

  return { rootId, focusId, peerId, loading, nodes, tree, votes, references, error, open, loadVotes, insert, castVote, reset }
})

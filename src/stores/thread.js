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
 * each fetched once. In a peer's thread (`peerId` set) nodes are marked
 * `remote` with that `peer_id`, and every request carries it: votes take the
 * peer from the voted node, so a vote on a card still shown from an earlier
 * thread goes to that card's peer.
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

  function fail (err) {
    if (err.kind === 'auth') useSessionStore().expire()
    else error.value = { kind: err.kind, message: err.message }
  }

  const mark = (entry) => (peerId.value ? { ...entry, remote: true, peer_id: peerId.value } : entry)

  /** The peer a thought is read from and voted on: its own, else the open thread's for an unknown id. */
  function peerOf (id) {
    const node = nodes.value[key(id)]
    if (node) return node.remote ? node.peer_id : null
    return peerId.value
  }

  async function fetchVotes (id, peer, valid) {
    try {
      const data = await useRhizome().votes(id, peer ?? undefined)
      if (!valid()) return
      votes.value[key(id)] = { ...votes.value[key(id)], original: data.original, aggregate: data.aggregate ?? null, iris: data.iris ?? null }
    } catch (err) {
      if (valid()) fail(err)
    }
  }

  // A reference that failed on the network is forgotten, so the next request asks again.
  function fetchReferences (entries, valid) {
    const wanted = entries.flatMap((entry) => entry.references ?? []).filter((id) => {
      if (requested.has(key(id))) return false
      requested.add(key(id))
      return true
    })
    const peer = peerId.value ?? undefined
    const asked = requested
    return Promise.all(wanted.map(async (id) => {
      let result
      try {
        result = { entry: (await useRhizome().reference(id, peer)).entry }
      } catch (err) {
        if (valid() && err.kind === 'auth') useSessionStore().expire()
        if (err.kind === 'network') {
          asked.delete(key(id))
          return
        }
        result = { unavailable: true }
      }
      if (valid()) references.value[key(id)] = result
    }))
  }

  function clearThread () {
    nodes.value = {}
    votes.value = {}
    references.value = {}
    requested = new Set()
  }

  /**
   * Loads the thread of `id`, then the focus votes and the references. A
   * different id or peer clears the thread shown until the answer. Never rejects.
   */
  async function open (id, peer_id = null) {
    const started = ++generation
    const valid = () => started === generation
    const nextPeer = peer_id || null
    if (key(id) !== key(focusId.value) || nextPeer !== peerId.value) clearThread()
    peerId.value = nextPeer
    loading.value = true
    error.value = null
    try {
      const data = await useRhizome().thread(id, nextPeer ?? undefined)
      if (!valid()) return
      clearThread()
      nodes.value = Object.fromEntries(data.nodes.map((entry) => [key(entry.id), mark(entry)]))
      rootId.value = data.root.id
      focusId.value = data.focus_id
      loading.value = false
      await Promise.all([fetchVotes(data.focus_id, nextPeer, valid), fetchReferences(data.nodes, valid)])
    } catch (err) {
      if (!valid()) return
      nodes.value = {}
      if (err.kind === 'notFound') error.value = { kind: 'notFound', message: 'Thought not found' }
      else fail(err)
    } finally {
      if (valid()) loading.value = false
    }
  }

  /**
   * Refreshes the vote summary of `id` from `peer` (by default the thought's
   * own peer), keeping my vote state. Never rejects.
   */
  function loadVotes (id, peer = peerOf(id)) {
    const started = epoch
    return fetchVotes(id, peer, () => started === epoch)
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
    const peer = peerOf(id)
    const before = votes.value[k]
    const had = before !== undefined
    const { mine: prevMine, queued: prevQueued } = before ?? {}
    votes.value[k] = { original: null, aggregate: null, iris: null, ...before, mine, pending: true, queued: false }
    const payload = { id: target, ...mine, ...(peer ? { peer_id: peer } : {}) }
    // The outbox follows the account (`epoch`); what is shown follows the thread too.
    const startedEpoch = epoch
    const startedGeneration = generation
    const sameAccount = () => startedEpoch === epoch
    const shown = () => sameAccount() && startedGeneration === generation
    try {
      await useRhizome().vote(payload)
      if (!sameAccount()) return
      if (shown()) votes.value[k].pending = false
      await useOutboxStore().dropQueuedVotes(target, peer)
      if (shown()) await loadVotes(target, peer)
    } catch (err) {
      if (!sameAccount()) return
      if (err.kind === 'auth') useSessionStore().expire()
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
      rollback(k, had, prevMine, prevQueued)
      if (err.kind !== 'auth') fail(err)
    }
  }

  /**
   * Puts back my vote state as it was before a failed vote, on the current
   * summary. A summary that did not exist before is dropped, so it is loaded again.
   */
  function rollback (k, had, mine, queued) {
    if (!had) {
      delete votes.value[k]
      return
    }
    const { mine: _mine, queued: _queued, ...rest } = votes.value[k]
    votes.value[k] = {
      ...rest,
      pending: false,
      ...(mine !== undefined ? { mine } : {}),
      ...(queued !== undefined ? { queued } : {})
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
    clearThread()
    error.value = null
  }

  return { rootId, focusId, peerId, loading, nodes, tree, votes, references, error, open, loadVotes, insert, castVote, reset }
})

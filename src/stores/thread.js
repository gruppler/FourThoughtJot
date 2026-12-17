import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { clamp } from 'src/services/rhizome/stake.js'
import { useSessionStore } from 'src/stores/session.js'
import { isQueueable, useOutboxStore } from 'src/stores/outbox.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useFeedReferencesStore } from 'src/stores/feed-references.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'

// The most references the node reads in one request.
const REFERENCE_BATCH = 50

/** The node's voter list (`include_voters`) in `latestVoters`' shape. */
const fromServer = (voters) => voters.map((vote) => ({
  speakerId: String(vote.speaker_id),
  name: vote.username || String(vote.speaker_id),
  verity: Number(vote.verity),
  valence: Number(vote.valence),
  timestamp: vote.timestamp ?? null,
  iris: Boolean(vote.iris)
}))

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

// Like Rhizome's `is_vote`: an assessment of the parent, or a reply that
// repeats the parent's thought and type.
const isVoteOn = (parent, row) =>
  row.assessment_of != null
    ? key(row.assessment_of) === key(parent.id)
    : key(row.reply_to) === key(parent.id) && row.thought === parent.thought && row.type === parent.type

const isIris = (row) => (row.source_kind ?? row.source?.kind) === 'iris'

/**
 * Each speaker's latest vote on `parent` among `rows` (its replies), newest
 * first, as `{ speakerId, name, verity, valence, timestamp, iris }`. Rows that
 * are replies rather than votes, and votes without a speaker, are skipped.
 */
export function latestVoters (parent, rows) {
  const newest = [...rows].sort((a, b) => -byTimeThenId({ entry: a }, { entry: b }))
  const seen = new Set()
  const voters = []
  for (const row of newest) {
    const speakerId = row.speaker_id ? String(row.speaker_id) : ''
    if (!speakerId || seen.has(speakerId) || !isVoteOn(parent, row)) continue
    seen.add(speakerId)
    voters.push({
      speakerId,
      name: row.username || speakerId,
      verity: Number(row.verity),
      valence: Number(row.valence),
      timestamp: row.timestamp ?? null,
      iris: isIris(row)
    })
  }
  return voters
}

/**
 * The open thread: its nodes keyed by `String(id)`, their reply tree, the
 * vote summaries asked for (`{ original, aggregate, iris, mine?, pending?,
 * queued? }`), who voted on each local thought (`voters`, from
 * `latestVoters`; a peer's thought has none), and referenced thoughts (`{ entry }` or `{ unavailable: true }`),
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
  // The thought the page asked for: the focus, unless it is a vote, whose
  // thought is focused instead (votes are not shown as thoughts).
  const askedId = ref(null)
  const peerId = ref(null)
  const loading = ref(false)
  const nodes = ref({})
  const votes = ref({})
  const voters = ref({})
  // Thoughts shown outside the open thread (feed cards) that a vote panel
  // works on, keyed like `nodes`. Opening a thread keeps them.
  const known = ref({})
  const references = ref({})
  const error = ref(null)

  const tree = computed(() => buildTree(Object.values(nodes.value)))

  // `generation` supersedes the answers of an earlier `open()`; `epoch`, bumped
  // by `reset()` only, also drops votes sent under the previous session.
  let generation = 0
  let epoch = 0
  // Reference ids asked for, answered or not. Kept across threads read from
  // the same node, as `references` is: a staked thought does not change.
  let requested = new Set()
  let referencesPeer = null

  function fail (err) {
    if (err.kind === 'auth') useSessionStore().expire()
    else error.value = { kind: err.kind, message: err.message }
  }

  const mark = (entry) => (peerId.value ? { ...entry, remote: true, peer_id: peerId.value } : entry)

  /** The thought `id`, from the open thread or else from `remember()`. */
  const entryOf = (id) => nodes.value[key(id)] ?? known.value[key(id)]

  /** Keeps `entry` (a feed card's thought), so votes on it work outside its thread. */
  function remember (entry) {
    if (entry?.id != null) known.value[key(entry.id)] = entry
  }

  /** The peer a thought is read from and voted on: its own, else the open thread's for an unknown id. */
  function peerOf (id) {
    const node = entryOf(id)
    if (node) return node.remote ? node.peer_id : null
    return peerId.value
  }

  // Rhizome's `/votes` sends only averages, and `/thread` leaves the vote
  // records out, but `/list?reply_to=` returns them with the replies.
  async function fetchVoters (id, peer, valid) {
    const parent = entryOf(id)
    if (peer || !parent || parent.remote) return
    try {
      const { entries } = await useRhizome().list({ reply_to: parent.id, limit: 500 })
      if (valid()) voters.value[key(id)] = latestVoters(parent, entries ?? [])
    } catch (err) {
      if (valid() && err.kind === 'auth') useSessionStore().expire()
    }
  }

  // A node with `vote_voters` sends the voters with the summary, a peer's too;
  // others need `/list` besides.
  async function fetchVotes (id, peer, valid) {
    if (await useCapabilitiesStore().supports('vote_voters')) return fetchSummary(id, peer, valid, true)
    await Promise.all([fetchSummary(id, peer, valid), fetchVoters(id, peer, valid)])
  }

  async function fetchSummary (id, peer, valid, withVoters = false) {
    // The card of this thought waits for this answer rather than asking too.
    const summaries = useVoteSummariesStore()
    const claimed = entryOf(id)
    if (claimed) summaries.claim(claimed)
    try {
      const data = await useRhizome().votes(id, peer ?? undefined, withVoters ? { include_voters: true } : {})
      if (!valid()) return
      if (Array.isArray(data.voters)) voters.value[key(id)] = fromServer(data.voters)
      votes.value[key(id)] = { ...votes.value[key(id)], original: data.original, aggregate: data.aggregate ?? null, iris: data.iris ?? null }
      // Cards read the shared summaries, so a vote cast here shows on its card.
      const node = entryOf(id)
      if (node) useVoteSummariesStore().put(node, data)
    } catch (err) {
      if (claimed) summaries.release(claimed)
      if (valid()) fail(err)
    }
  }

  /** A thought already loaded from `peer` (null for this node) whose id or stake id is `id`. */
  function loaded (id, peer) {
    const k = key(id)
    const from = (entry) => entry && (peer ? entry.remote && entry.peer_id === peer : !entry.remote)
    const match = (entry) => from(entry) && (key(entry.id) === k || entry.stake_id === id)
    const direct = [nodes.value[k], known.value[k], useFeedStore().byId[k]].find(match)
    if (direct) return direct
    const found = [...Object.values(nodes.value), ...Object.values(known.value), ...useFeedStore().entries].find(match)
    if (found) return found
    // A thought the feed's cards cite, read there already.
    const cited = useFeedReferencesStore().entryFor(id, peer)
    return cited ? (peer ? { ...cited, remote: true, peer_id: peer } : cited) : null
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
    // Kept while it is still the cache it was asked for, even after another thread opened.
    const current = () => asked === requested
    const unread = wanted.filter((id) => {
      // As in Rhizome, a thought already loaded here (this thread, the feed) is not asked for again.
      const have = loaded(id, peer ?? null)
      if (have && current()) references.value[key(id)] = { entry: have }
      return !have
    })
    if (!unread.length) return Promise.resolve()
    return useCapabilitiesStore().supports('references_batch').then((batch) =>
      (batch ? fetchReferenceBatches : fetchEachReference)(unread, peer, asked, current, valid))
  }

  async function fetchReferenceBatches (ids, peer, asked, current, valid) {
    for (let i = 0; i < ids.length; i += REFERENCE_BATCH) {
      const chunk = ids.slice(i, i + REFERENCE_BATCH)
      try {
        const data = await useRhizome().references(chunk, peer)
        if (!current()) return
        for (const id of chunk) {
          const entry = data.entries?.[String(id)]
          references.value[key(id)] = entry
            ? { entry }
            : { unavailable: true, reason: data.unavailable?.[String(id)] ?? '' }
        }
      } catch (err) {
        if (valid() && err.kind === 'auth') useSessionStore().expire()
        // Asked again next time, as a single reference that failed on the network is.
        for (const id of chunk) asked.delete(key(id))
      }
    }
  }

  function fetchEachReference (ids, peer, asked, current, valid) {
    return Promise.all(ids.map(async (id) => {
      let result
      try {
        result = { entry: (await useRhizome().reference(id, peer)).entry }
      } catch (err) {
        if (valid() && err.kind === 'auth') useSessionStore().expire()
        if (err.kind === 'network') {
          asked.delete(key(id))
          return
        }
        result = { unavailable: true, reason: err.message || '' }
      }
      if (current()) references.value[key(id)] = result
    }))
  }


  function clearThread () {
    nodes.value = {}
    votes.value = {}
    voters.value = {}
  }

  /** Keeps the references read so far while threads come from `peer` (null for this node). */
  function referencesFrom (peer) {
    if (peer === referencesPeer) return
    referencesPeer = peer
    references.value = {}
    requested = new Set()
  }

  /**
   * Loads the thread of `id`, then the focus votes and the references. A
   * different id or peer clears the thread shown until the answer. With
   * `within`, a thought of the thread already shown only takes the focus:
   * `/thread` sent the whole tree. Never rejects.
   */
  async function open (id, peer_id = null, { within = false } = {}) {
    const started = ++generation
    const valid = () => started === generation
    const nextPeer = peer_id || null
    const previous = askedId.value
    askedId.value = id
    if (within && nextPeer === peerId.value && !loading.value && !error.value && nodes.value[key(id)]) {
      focusId.value = nodes.value[key(id)].id
      if (!votes.value[key(id)]) await fetchVotes(focusId.value, nextPeer, valid)
      return
    }
    if (key(id) !== key(previous) || nextPeer !== peerId.value) clearThread()
    referencesFrom(nextPeer)
    peerId.value = nextPeer
    // A thread opened from its thought in the feed shows that thought while the rest comes.
    if (!Object.keys(nodes.value).length) {
      const have = loaded(id, nextPeer)
      if (have && have.reply_to == null) {
        nodes.value = { [key(have.id)]: mark(have) }
        rootId.value = have.id
        focusId.value = have.id
        fetchReferences([have], valid)
      }
    }
    loading.value = true
    error.value = null
    try {
      const withVotes = await useCapabilitiesStore().supports('thread_votes')
      const data = await useRhizome().thread(id, nextPeer ?? undefined, { include_votes: withVotes })
      if (!valid()) return
      clearThread()
      nodes.value = Object.fromEntries(data.nodes.map((entry) => [key(entry.id), mark(entry)]))
      // Each card's summary came with the thread, so it asks for none.
      const summaries = useVoteSummariesStore()
      for (const node of Object.values(nodes.value)) if (node.votes) summaries.put(node, node.votes)
      rootId.value = data.root.id
      const focus = nodes.value[key(data.focus_id)] ? data.focus_id : await votedOn(data.focus_id, nextPeer)
      if (!valid()) return
      focusId.value = focus
      loading.value = false
      await Promise.all([fetchVotes(focus, nextPeer, valid), fetchReferences(data.nodes, valid)])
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
   * Reads the thread shown again, quietly: no skeletons and nothing cleared,
   * so replies that arrived since join the cards already shown. A thread
   * opened meanwhile wins. Never rejects.
   */
  async function refresh () {
    if (loading.value || error.value || rootId.value == null || askedId.value == null) return
    const started = generation
    const valid = () => started === generation && !loading.value
    const peer = peerId.value
    try {
      const withVotes = await useCapabilitiesStore().supports('thread_votes')
      const data = await useRhizome().thread(askedId.value, peer ?? undefined, { include_votes: withVotes })
      if (!valid()) return
      const added = data.nodes.filter((entry) => !nodes.value[key(entry.id)])
      nodes.value = Object.fromEntries(data.nodes.map((entry) => [key(entry.id), mark(entry)]))
      const summaries = useVoteSummariesStore()
      for (const node of Object.values(nodes.value)) if (node.votes) summaries.put(node, node.votes)
      await fetchReferences(added, valid)
    } catch {
      // The next change or check tries again.
    }
  }

  // The thought of the thread that vote `id` is on, or `id` when it is not a vote on one shown.
  async function votedOn (id, peer) {
    try {
      const { entry } = await useRhizome().reference(id, peer ?? undefined)
      const on = entry?.assessment_of ?? entry?.reply_to
      return on != null && nodes.value[key(on)] ? nodes.value[key(on)].id : id
    } catch {
      return id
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
    const node = entryOf(k)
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
    known.value = {}
    clearThread()
    referencesPeer = undefined
    referencesFrom(null)
    error.value = null
  }

  return { rootId, focusId, askedId, peerId, loading, nodes, tree, votes, voters, known, references, error, entryOf, remember, open, refresh, loadVotes, insert, castVote, reset }
})

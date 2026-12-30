import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSpeakerGroupsStore } from 'src/stores/speaker-groups.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useSessionStore } from 'src/stores/session.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { useRepliesSeenStore } from 'src/stores/replies-seen.js'
import { activityOf, mergeFeeds, stakeOf } from 'src/utils/merge-feeds.js'

export const DEFAULT_FILTERS = Object.freeze({
  q: '', type: '', domain: '', tier: '', source: 'all', speaker: '', speakerName: '', dateStart: '', dateEnd: '', group: ''
})

/** How long a page waits for peers before it shows without the slow ones, which join it when they answer. */
export const PEER_PATIENCE_MS = 1000
/** When to look again after a peer's page came from the node's cache, which it then renews. */
export const STALE_MS = 4000
// The tiers a node shows its peers; their search does not narrow by tier itself.
const SHARED_TIERS = ['local', 'global']

const TEXT_FILTERS = ['q', 'type', 'domain', 'tier']

/**
 * A search of this node's feed shows first up to `MEANING_LIMIT` thoughts
 * nearest in meaning, those within `MEANING_MARGIN` of the nearest one's
 * score: scores bunch together, so how far behind the nearest a thought falls
 * says more than its score alone.
 */
export const MEANING_LIMIT = 20
export const MEANING_MARGIN = 0.06

const plain = (value) => JSON.parse(JSON.stringify(value))

const isDefault = (filters) => Object.keys(DEFAULT_FILTERS).every((key) => filters[key] === DEFAULT_FILTERS[key])

/**
 * The browse list. `filters.source` is `'all'` (root thoughts here and on
 * every approved peer, newest first, each once), `'node'` (this node's only),
 * `'mine'` (those of the signed-in speaker) or `{ peer: node_id }` (a search
 * of an approved peer, whose entries are keyed by `stake_id` and marked
 * `remote`). `filters.speaker` narrows this node's thoughts to one speaker
 * id; `speakerName` only labels it. `filters.group` narrows it to a saved
 * speaker group's members on this node. Empty text filters are not sent. Cursors are opaque and passed
 * back unchanged. Words searched for on this node (`filters.q`) list first the
 * thoughts nearest in meaning, where the node offers it, then those holding
 * the words, page after page.
 *
 * Each `load()` supersedes any load or `loadMore()` still out: only the
 * latest one's answer is applied. The first page of the default filters is
 * saved under `KEYS.feedLastPage` with its owner (`speakerId`, `nodeUrl`),
 * unless the owner changed while the page was out.
 * When the node cannot be reached, `offline` is set and the list holds that
 * page only for the default filters and the same owner, without a cursor;
 * otherwise it is empty. `auth` errors expire the session, as does `'mine'`
 * without a signed-in speaker; any other failure is kept in `error` as
 * `{ kind, message }`. A peer that cannot be read is left out and named in
 * `missing` (node ids). `reset()` forgets everything for a new session.
 */
export const useFeedStore = defineStore('feed', () => {
  const filters = ref({ ...DEFAULT_FILTERS })
  const ids = ref([])
  const byId = ref({})
  const nextCursor = ref(null)
  const loading = ref(false)
  const loadingMore = ref(false)
  const offline = ref(false)
  const error = ref(null)
  const peers = ref([])
  const missing = ref([])
  /**
   * Thoughts newer than the top of the list, found by `checkNew()` and not
   * shown yet, newest first. `waitingMore` is set when the first page held
   * nothing already shown, so there may be more than these.
   */
  const waiting = ref([])
  const waitingMore = ref(false)
  let checking = null
  /**
   * What the list held when new thoughts were last put on top: each thought's
   * latest activity then, by `stakeOf()`. Empty until then for these filters.
   */
  const read = ref(new Map())
  /**
   * Where the reader was in each list of filters, by `feedKey()`: the ids of
   * the thought at the top of the view and of the few after it (in case it is
   * gone), and how far below the filter bar its top edge was.
   */
  const anchors = ref({})

  const entries = computed(() => ids.value.map((id) => byId.value[id]))

  /**
   * The visit: `since` is the latest activity (ms) the account had caught up
   * with when the list was loaded, null when it never has; `caughtUp` whether
   * it has since. `visited` is false until `startVisit()`.
   */
  const since = ref(null)
  const caughtUp = ref(false)
  const visited = ref(false)

  const unfiltered = computed(() => isDefault(filters.value))

  function startVisit (seen) {
    since.value = seen
    caughtUp.value = false
    visited.value = true
  }

  // The reader's own thoughts, and threads whose replies they have read here, are not news.
  function isNews (entry) {
    if (activityOf(entry) > Date.now() || entry.speaker_id === owner().speakerId) return false
    const answered = entry.last_reply_at && Date.parse(entry.timestamp) <= since.value
    return !answered || entry.remote || useRepliesSeenStore().isNew(entry)
  }

  // Where what was read before this visit begins; -1 while that is not loaded.
  const visitLine = computed(() => entries.value.findIndex((entry) => activityOf(entry) <= since.value))

  /** What is new since the last visit: how many are loaded, and whether there may be `more`. */
  const news = computed(() => {
    if (since.value === null || !unfiltered.value) return { count: 0, more: false }
    const fresh = visitLine.value < 0 ? entries.value : entries.value.slice(0, visitLine.value)
    return { count: fresh.filter(isNews).length, more: visitLine.value < 0 && Boolean(nextCursor.value) }
  })

  const before = (index) => (index > 0 ? ids.value[index] : null)
  // Below the thoughts last put on top; else below what is new since the last visit.
  const line = computed(() => {
    if (read.value.size) return entries.value.findIndex(wasRead)
    return news.value.count ? visitLine.value : 0
  })
  // How far down the reader has still to come: the visit's own line first.
  const unreadLine = computed(() => (news.value.count && !caughtUp.value ? visitLine.value : line.value))

  /**
   * The id of the first thought read before: before the last new ones were
   * put on top, or else before this visit. Null when nothing is new, or no
   * such thought is loaded yet.
   */
  const firstRead = computed(() => before(line.value))

  /** The id of the thought that, once reached, leaves nothing new unread; null as for `firstRead`. */
  const firstCaughtUp = computed(() => before(unreadLine.value))

  /** Whether the list reaches back to that thought. */
  const lineLoaded = computed(() => unreadLine.value >= 0)

  // A thought a reply has moved up since is new again.
  function wasRead (entry) {
    const stake = stakeOf(entry)
    return read.value.has(stake) && read.value.get(stake) === entry.last_activity
  }

  let generation = 0
  // Bumped by `reset()` only, so a peer list asked for by an earlier session is dropped.
  let epoch = 0
  let moreRun = 0
  // Whether `error` came from `loadMore()`, so `retry()` asks for that page again.
  let moreFailed = false
  // The peer list on its way, and the peers still to join the first page.
  let peersLoading = null
  let joining = null

  /** The peers whose thoughts the filters take in: a speaker or a group is this node's. */
  function sharing () {
    const { source, speaker, group, tier } = filters.value
    if (source !== 'all' || speaker || group || (tier && !SHARED_TIERS.includes(tier))) return []
    return peers.value.map((peer) => peer.node_id)
  }

  function query () {
    const { source } = filters.value
    const sent = {}
    for (const key of TEXT_FILTERS) if (filters.value[key]) sent[key] = filters.value[key]
    // Rhizome's timeline: whole days, both ends included.
    if (filters.value.dateStart) sent.date_start = filters.value.dateStart
    if (filters.value.dateEnd) sent.date_end = filters.value.dateEnd
    // The feed lists only thoughts that start a thread; one person's (or a
    // group's) thoughts include their replies, each card showing what it answers.
    const roots = filters.value.speaker || filters.value.group || source === 'mine' ? {} : { roots: 1 }
    if (source?.peer) return { ...sent, ...(filters.value.speaker ? { speaker_id: filters.value.speaker } : {}), ...roots, include_reply_counts: 1 }
    if (source === 'mine') {
      const speaker = owner().speakerId
      if (!speaker) throw new RhizomeError('auth', { message: 'not signed in' })
      sent.speaker_id = speaker
    } else if (filters.value.speaker) {
      sent.speaker_id = filters.value.speaker
    }
    return { ...sent, ...roots }
  }

  function owner () {
    const session = useSessionStore()
    return { speakerId: session.account?.speaker?.speaker_id ?? null, nodeUrl: session.nodeUrl }
  }

  const ownedByCurrent = (saved) => {
    const { speakerId, nodeUrl } = owner()
    return Boolean(speakerId) && saved?.speakerId === speakerId && saved.nodeUrl === nodeUrl
  }

  /**
   * The current filters as `/list` takes them on this node, or null for a
   * group with no members here. Only a group waits, to read its members.
   */
  function localQuery () {
    const sent = query()
    if (!filters.value.group) return sent
    return withGroup(sent)
  }

  // A group lists its members on this node; one with none here lists nothing.
  async function withGroup (sent) {
    const groups = useSpeakerGroupsStore()
    await groups.load()
    const selectors = groups.selectors(filters.value.group).slice(0, 100)
    if (!selectors.length) return null
    return { ...sent, speakers: JSON.stringify(selectors) }
  }

  /**
   * The thoughts nearest in meaning to the words searched for, as feed cards,
   * or null where there are no words, the node cannot search its feed so
   * (`feed_search`), or its model does not answer.
   */
  async function nearest (sent) {
    if (!sent.q || !(await useCapabilitiesStore().supports('feed_search'))) return null
    try {
      const { q, ...filtersSent } = sent
      const { entries } = await useRhizome().search(q, {
        ...filtersSent, limit: MEANING_LIMIT, include_reply_counts: 1, include_origin: 1, include_votes: 1
      })
      const top = entries?.[0]?.score ?? 0
      if (!(top > 0)) return null
      return entries.filter((entry) => entry.assessment_of == null && entry.score >= top - MEANING_MARGIN)
    } catch {
      return null
    }
  }

  /** A page of this node's thoughts, the first `near` of them there for their meaning. */
  async function localPage (cursor) {
    let local = localQuery()
    if (local instanceof Promise) local = await local
    if (!local) return { entries: [], nextCursor: null }
    let sent = cursor ? { ...local, cursor } : local
    // A node that can puts a thread whose latest reply is newest first.
    const capabilities = useCapabilitiesStore()
    const activity = capabilities.features ? capabilities.has('activity_order') : await capabilities.supports('activity_order')
    if (activity) sent = { ...sent, sort: 'activity' }
    const [data, near] = await Promise.all([
      useRhizome().list({ ...sent, include_votes: 1 }),
      cursor ? null : nearest(local)
    ])
    // The nearest in meaning first, then the thoughts holding the words; later pages hold the words.
    const shown = new Set((near ?? []).map((entry) => String(entry.id)))
    const entries = [...(near ?? []), ...data.entries.filter((entry) => !shown.has(String(entry.id)))]
    // Each entry's vote summary comes with it, so its card needs no request of its own.
    const summaries = useVoteSummariesStore()
    for (const entry of entries) if (entry.votes) summaries.put(entry, entry.votes)
    return { entries, near: near?.length ?? 0, nextCursor: data.next_cursor ?? null }
  }

  async function peerPage (peer, cursor) {
    const data = await useRhizome().peerSearch(peer, {
      ...query(), include_reply_counts: 1, ...(cursor ? { cursor } : {})
    })
    return {
      stale: data.stale === true,
      entries: data.entries.map((entry) => ({
        ...entry,
        id: entry.stake_id,
        remote: true,
        peer_id: peer,
        reply_count: data.reply_counts?.[entry.stake_id] ?? 0,
        local_username: data.local_names?.[entry.stake_id]
      })),
      nextCursor: data.next_cursor ?? null
    }
  }

  /** Reads on in `source` until it has thoughts to give or ends. Only this node's (no `peer`) rejects. */
  async function refill (source, seen) {
    let { entries, cursor, more, near = 0, stale = false, failed = false } = source
    const { tier } = filters.value
    try {
      while (more && !entries.length) {
        const page = await (source.peer ? peerPage(source.peer, cursor) : localPage(cursor))
        entries = page.entries.filter((entry) => !seen.includes(stakeOf(entry)) && (!source.peer || !tier || entry.tier === tier))
        near = page.near ?? 0
        stale ||= page.stale === true
        more = Boolean(page.nextCursor) && page.nextCursor !== cursor && page.entries.length > 0
        cursor = page.nextCursor
      }
    } catch (err) {
      if (!source.peer) throw err
      more = false
      failed = true
    }
    return { ...source, entries, cursor, more, near, stale, failed }
  }

  /** One page from `sources`, each refilled, whose cursor holds what is left of them. */
  async function mergedPage (sources, seen) {
    let entries = []
    const [local] = sources
    // Those nearest in meaning stay first, whatever their time.
    if (local.near) {
      entries = local.entries.slice(0, local.near)
      seen = [...seen, ...entries.map(stakeOf)]
      sources = [{ ...local, entries: local.entries.slice(local.near), near: 0 }, ...sources.slice(1)]
    }
    for (;;) {
      const merged = mergeFeeds(sources, seen)
      ;({ sources, seen } = merged)
      entries = [...entries, ...merged.entries]
      const left = sources.some((source) => source.more || source.entries.length)
      if (entries.length || !left) {
        return {
          entries,
          nextCursor: left ? { sources, seen } : null,
          stale: sources.some((source) => source.stale),
          missing: sources.filter((source) => source.failed).map((source) => source.peer)
        }
      }
      sources = await Promise.all(sources.map((source) => refill(source, merged.seen)))
    }
  }

  /**
   * The first page of the filters, or the one at `cursor`. A first page waits
   * `patience` ms for peers (as long as they take, if null); without the slow
   * ones it comes with `late`, the promise of the page they are in.
   */
  async function fetchPage (cursor, patience = PEER_PATIENCE_MS) {
    const peer = filters.value.source?.peer
    if (peer) return peerPage(peer, cursor)
    if (cursor?.sources) return mergedPage(await Promise.all(cursor.sources.map((source) => refill(source, cursor.seen))), cursor.seen)
    if (!cursor && filters.value.source === 'all' && peersLoading) await peersLoading
    const from = cursor ? [] : sharing()
    if (!from.length) return localPage(cursor)
    const start = { entries: [], cursor: null, more: true }
    const ready = []
    const remote = Promise.all(from.map((id, i) => refill({ ...start, peer: id }, []).then((source) => (ready[i] = source))))
    let timer
    const waited = patience === null
      ? remote
      : Promise.race([remote, new Promise((resolve) => { timer = setTimeout(resolve, patience) })])
    try {
      const [local] = await Promise.all([refill(start, []), waited])
      const answered = ready.filter(Boolean)
      const page = await mergedPage([local, ...answered], [])
      if (answered.length === from.length) return page
      return { ...page, late: remote.then((all) => mergedPage([local, ...all], [])) }
    } finally {
      clearTimeout(timer)
    }
  }

  function show (list, cursor) {
    waiting.value = []
    waitingMore.value = false
    ids.value = list.map((entry) => entry.id)
    byId.value = Object.fromEntries(list.map((entry) => [entry.id, entry]))
    nextCursor.value = cursor
  }

  function fail (err) {
    if (err.kind === 'auth') useSessionStore().expire()
    else error.value = { kind: err.kind, message: err.message }
  }

  async function showSaved (started) {
    let saved = null
    if (isDefault(filters.value)) {
      try {
        saved = await getKV().get(KEYS.feedLastPage)
      } catch {}
      if (started !== generation) return
    }
    offline.value = true
    show(ownedByCurrent(saved) ? saved.entries : [], null)
  }

  // Saved only for the owner the page was asked for, and only while that owner is current.
  function save (page, asked) {
    const { speakerId, nodeUrl } = owner()
    if (!speakerId || speakerId !== asked.speakerId || nodeUrl !== asked.nodeUrl || !isDefault(filters.value)) return
    const value = plain({
      speakerId,
      nodeUrl,
      filters: filters.value,
      entries: page.entries,
      nextCursor: page.nextCursor?.sources ? null : page.nextCursor,
      savedAt: new Date().toISOString()
    })
    return getKV().set(KEYS.feedLastPage, value).catch(() => {})
  }

  /** Loads the first page for the current filters. Never rejects. */
  async function load () {
    const started = ++generation
    const asked = owner()
    moreFailed = false
    joining = null
    loading.value = true
    try {
      const page = await fetchPage(null)
      if (started !== generation) return
      show(page.entries, page.nextCursor)
      missing.value = page.missing ?? []
      if (page.late) joining = page.late.then((full) => join(page, full, started, asked), () => {})
      if (page.stale) lookAgain(started)
      offline.value = false
      error.value = null
      loading.value = false
      await save(page, asked)
    } catch (err) {
      if (started !== generation) return
      if (err.kind === 'network') await showSaved(started)
      else fail(err)
    } finally {
      if (started === generation) loading.value = false
    }
  }

  /** Puts `full`, which slow peers are in, in place of `page`, keeping what came since. */
  function join (page, full, started, asked) {
    if (started !== generation) return
    joining = null
    const given = new Set(page.entries.map((entry) => entry.id))
    const since = entries.value.filter((entry) => !given.has(entry.id))
    const held = new Set(since.map(stakeOf))
    const list = [...since, ...full.entries.filter((entry) => !held.has(stakeOf(entry)))]
    byId.value = Object.fromEntries(list.map((entry) => [entry.id, byId.value[entry.id] ?? entry]))
    ids.value = list.map((entry) => entry.id)
    nextCursor.value = full.nextCursor
    missing.value = full.missing
    if (full.stale) lookAgain(started)
    return save(full, asked)
  }

  function lookAgain (started) {
    setTimeout(() => { if (started === generation) checkNew() }, STALE_MS)
  }

  /** Merges `patch` into the filters, clears the list, and loads page 1. */
  function setFilters (patch) {
    filters.value = { ...filters.value, ...patch }
    read.value = new Map()
    show([], null)
    return load()
  }

  /** Appends the next page, skipping ids already shown. Never rejects. */
  async function loadMore () {
    if (!nextCursor.value || loading.value || loadingMore.value) return
    const started = generation
    const run = ++moreRun
    loadingMore.value = true
    try {
      if (joining) await joining
      if (started !== generation || !nextCursor.value) return
      const page = await fetchPage(nextCursor.value)
      if (started !== generation) return
      const held = new Set(entries.value.map(stakeOf))
      const fresh = page.entries.filter((entry) => !(entry.id in byId.value) && !held.has(stakeOf(entry)))
      if (page.missing) missing.value = page.missing
      for (const entry of fresh) byId.value[entry.id] = entry
      ids.value.push(...fresh.map((entry) => entry.id))
      nextCursor.value = page.nextCursor
      error.value = null
    } catch (err) {
      if (started !== generation) return
      moreFailed = true
      fail(err)
    } finally {
      if (run === moreRun) loadingMore.value = false
    }
  }

  /**
   * Asks the node for the first page again and keeps the thoughts above the
   * first one already shown in `waiting`, leaving the list as it is. An empty
   * list takes them at once. Not for a peer's search, nor while loading,
   * offline or failed. Concurrent calls share one request. Never rejects.
   */
  function checkNew () {
    if (filters.value.source?.peer || loading.value || offline.value || error.value) return Promise.resolve()
    if (checking) return checking
    const started = generation
    checking = fetchPage(null).then((page) => {
      if (started !== generation || loading.value) return
      if (!ids.value.length) {
        if (page.entries.length) show(page.entries, page.nextCursor)
        return
      }
      // A thought already shown counts too when a reply has moved it up.
      const fresh = []
      let overlap = false
      for (const entry of page.entries) {
        if (entry.id in byId.value && !moved(entry)) {
          overlap = true
          break
        }
        fresh.push(entry)
      }
      waiting.value = fresh
      waitingMore.value = !overlap && fresh.length > 0
    }, () => {}).finally(() => {
      checking = null
    })
    return checking
  }

  /**
   * Puts the waiting thoughts at the top of the list. When there may be more
   * than those, loads page 1 afresh instead, so no thought is skipped. What
   * was listed until now counts as read, for `firstRead`.
   */
  function showNew () {
    const news = new Set(waiting.value.map(stakeOf))
    read.value = new Map(entries.value.filter((entry) => !news.has(stakeOf(entry))).map((entry) => [stakeOf(entry), entry.last_activity]))
    if (waitingMore.value) return load()
    const fresh = waiting.value.filter((entry) => !(entry.id in byId.value) || moved(entry))
    // A peer's thought shown here gives way to this node's own copy, made by a reply.
    const top = new Set(fresh.map(stakeOf))
    for (const entry of fresh) byId.value[entry.id] = entry
    ids.value = [...fresh.map((entry) => entry.id), ...ids.value.filter((id) => !top.has(stakeOf(byId.value[id])))]
    waiting.value = []
    return Promise.resolve()
  }

  // Whether `entry` is shown with an older latest activity than it now has.
  function moved (entry) {
    const shown = byId.value[entry.id]
    return Boolean(shown && entry.last_activity && entry.last_activity !== shown.last_activity)
  }

  /** Repeats the request that set `error`: the next page, or else page 1. */
  function retry () {
    return moreFailed ? loadMore() : load()
  }

  /** Replaces the entry with the same id in place, or puts it first. */
  function upsert (entry) {
    // The reader's own reply does not make a thought they had read new.
    const shown = byId.value[entry.id]
    if (shown && wasRead(shown)) read.value.set(stakeOf(entry), entry.last_activity)
    if (!(entry.id in byId.value)) ids.value.unshift(entry.id)
    byId.value[entry.id] = entry
  }

  /**
   * Loads the approved peers. A node that does not show them to members, or
   * any other failure but `auth`, leaves the list empty.
   */
  function loadPeers () {
    const run = readPeers().finally(() => {
      if (peersLoading === run) peersLoading = null
    })
    peersLoading = run
    return run
  }

  async function readPeers () {
    const started = epoch
    let list = []
    try {
      list = (await useRhizome().peers()).peers ?? []
    } catch (err) {
      if (err.kind === 'auth' && started === epoch) useSessionStore().expire()
    }
    if (started === epoch) peers.value = list
  }

  /**
   * Every thought the current filters match, read page by page from the first
   * (up to `maxPages`), for export, or `{ csv }` where the node writes it.
   * Leaves the shown list alone. Rejects with the node's error.
   */
  async function collect ({ maxPages = 100 } = {}) {
    if (peersLoading) await peersLoading
    // A node with `export_scope` writes the CSV of every match of its own, in one request.
    if (!filters.value.source?.peer && !sharing().length && await useCapabilitiesStore().supports('export_scope')) {
      const sent = await localQuery()
      if (!sent) return { entries: [], complete: true }
      return { csv: await useRhizome().exportCsv({ ...sent, scope: 'all', order: 'desc' }), complete: true }
    }
    const all = []
    const seen = new Set()
    let cursor = null
    for (let page = 0; page < maxPages; page++) {
      const result = await fetchPage(cursor, null)
      for (const entry of result.entries) {
        if (seen.has(String(entry.id))) continue
        seen.add(String(entry.id))
        all.push(entry)
      }
      cursor = result.nextCursor
      if (!cursor) return { entries: all, complete: true }
    }
    return { entries: all, complete: false }
  }

  /**
   * The first and last thought's times (`{ min, max }`) of the current
   * source, for the timeline; null until read or when it cannot be.
   */
  const range = ref(null)
  let rangeRun = 0
  async function loadRange () {
    const run = ++rangeRun
    const peer = filters.value.source?.peer
    try {
      const data = peer ? (await useRhizome().peerContext(peer)).range : await useRhizome().range()
      const others = await Promise.all(sharing().map((id) => useRhizome().peerContext(id).then((context) => context.range, () => null)))
      const known = [data, ...others].filter((one) => one?.min && one?.max)
      if (run !== rangeRun) return
      range.value = known.length
        ? { min: known.map((one) => one.min).sort()[0], max: known.map((one) => one.max).sort().at(-1) }
        : null
    } catch {
      if (run === rangeRun) range.value = null
    }
  }

  /** Restores the initial state and drops every answer still out. */
  function reset () {
    generation++
    epoch++
    moreRun++
    moreFailed = false
    filters.value = { ...DEFAULT_FILTERS }
    read.value = new Map()
    since.value = null
    caughtUp.value = false
    visited.value = false
    show([], null)
    loading.value = false
    loadingMore.value = false
    offline.value = false
    error.value = null
    peers.value = []
    missing.value = []
    peersLoading = null
    joining = null
    anchors.value = {}
    checking = null
    rangeRun++
    range.value = null
  }

  return {
    waiting,
    waitingMore,
    firstRead,
    firstCaughtUp,
    lineLoaded,
    news,
    since,
    caughtUp,
    visited,
    unfiltered,
    startVisit,
    checkNew,
    showNew,
    anchors,
    filters,
    ids,
    byId,
    entries,
    nextCursor,
    loading,
    loadingMore,
    offline,
    error,
    peers,
    missing,
    load,
    setFilters,
    loadMore,
    collect,
    range,
    loadRange,
    retry,
    upsert,
    loadPeers,
    reset
  }
})

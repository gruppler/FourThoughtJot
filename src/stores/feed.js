import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'

export const DEFAULT_FILTERS = Object.freeze({ q: '', type: '', domain: '', tier: '', source: 'all' })

const TEXT_FILTERS = ['q', 'type', 'domain', 'tier']

const plain = (value) => JSON.parse(JSON.stringify(value))

const isDefault = (filters) => Object.keys(DEFAULT_FILTERS).every((key) => filters[key] === DEFAULT_FILTERS[key])

/**
 * The browse list. `filters.source` is `'all'` (root thoughts), `'mine'`
 * (root thoughts by the signed-in speaker) or `{ peer: node_id }` (a search
 * of an approved peer, whose entries are keyed by `stake_id` and marked
 * `remote`). Empty text filters are not sent. Cursors are opaque and passed
 * back unchanged.
 *
 * Each `load()` supersedes any load or `loadMore()` still out: only the
 * latest one's answer is applied. The first page of the default filters is
 * saved under `KEYS.feedLastPage`; when the node cannot be reached, that page
 * is shown with `offline` set and no cursor. `auth` errors expire the
 * session; any other failure is kept in `error` as `{ kind, message }`.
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

  const entries = computed(() => ids.value.map((id) => byId.value[id]))

  let generation = 0
  // Whether `error` came from `loadMore()`, so `retry()` asks for that page again.
  let moreFailed = false

  function query () {
    const { source } = filters.value
    const sent = {}
    for (const key of TEXT_FILTERS) if (filters.value[key]) sent[key] = filters.value[key]
    if (source?.peer) return { ...sent, include_reply_counts: 1 }
    if (source === 'mine') sent.speaker_id = useSessionStore().account?.speaker?.speaker_id
    return { ...sent, roots: 1 }
  }

  async function fetchPage (cursor) {
    const peer = filters.value.source?.peer
    const sent = cursor ? { ...query(), cursor } : query()
    if (!peer) {
      const data = await useRhizome().list(sent)
      return { entries: data.entries, nextCursor: data.next_cursor ?? null }
    }
    const data = await useRhizome().peerSearch(peer, sent)
    return {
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

  function show (list, cursor) {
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
    try {
      saved = await getKV().get(KEYS.feedLastPage)
    } catch {}
    if (started !== generation) return
    offline.value = true
    show(saved?.entries ?? [], null)
  }

  /** Loads the first page for the current filters. Never rejects. */
  async function load () {
    const started = ++generation
    moreFailed = false
    loading.value = true
    try {
      const page = await fetchPage(null)
      if (started !== generation) return
      show(page.entries, page.nextCursor)
      offline.value = false
      error.value = null
      loading.value = false
      if (isDefault(filters.value)) {
        const value = plain({ filters: filters.value, entries: page.entries, nextCursor: page.nextCursor, savedAt: new Date().toISOString() })
        await getKV().set(KEYS.feedLastPage, value).catch(() => {})
      }
    } catch (err) {
      if (started !== generation) return
      if (err.kind === 'network') await showSaved(started)
      else fail(err)
    } finally {
      if (started === generation) loading.value = false
    }
  }

  /** Merges `patch` into the filters, clears the list, and loads page 1. */
  function setFilters (patch) {
    filters.value = { ...filters.value, ...patch }
    show([], null)
    return load()
  }

  /** Appends the next page, skipping ids already shown. Never rejects. */
  async function loadMore () {
    if (!nextCursor.value || loading.value || loadingMore.value) return
    const started = generation
    loadingMore.value = true
    try {
      const page = await fetchPage(nextCursor.value)
      if (started !== generation) return
      const fresh = page.entries.filter((entry) => !(entry.id in byId.value))
      for (const entry of fresh) byId.value[entry.id] = entry
      ids.value.push(...fresh.map((entry) => entry.id))
      nextCursor.value = page.nextCursor
      error.value = null
    } catch (err) {
      if (started !== generation) return
      moreFailed = true
      fail(err)
    } finally {
      loadingMore.value = false
    }
  }

  /** Repeats the request that set `error`: the next page, or else page 1. */
  function retry () {
    return moreFailed ? loadMore() : load()
  }

  /** Replaces the entry with the same id in place, or puts it first. */
  function upsert (entry) {
    if (!(entry.id in byId.value)) ids.value.unshift(entry.id)
    byId.value[entry.id] = entry
  }

  /**
   * Loads the approved peers. A node that does not show them to members, or
   * any other failure but `auth`, leaves the list empty.
   */
  async function loadPeers () {
    try {
      peers.value = (await useRhizome().peers()).peers ?? []
    } catch (err) {
      if (err.kind === 'auth') useSessionStore().expire()
      peers.value = []
    }
  }

  return {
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
    load,
    setFilters,
    loadMore,
    retry,
    upsert,
    loadPeers
  }
})

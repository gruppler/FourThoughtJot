import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'
import { isOwn, ownQueries } from '../own.js'
import { when } from '../rules.js'

const PAGE = 30
const ASKED = 50

/**
 * All of the person's own health thoughts and their Nurse's, newest first, a
 * page at a time. Two listings hold them (`ownQueries`), each with a cursor of
 * its own, and are merged: a thought is taken only when the next of both is
 * known, so none turns up later above one already shown. A failed page is
 * kept in `error`, and `more()` goes on from where it stopped. `done` is set
 * when both have ended. Kept for coming Back to the list.
 */
export const useOwnThoughtsStore = defineStore('health-own-thoughts', () => {
  const entries = ref([])
  const loading = ref(false)
  const error = ref(null)
  const done = ref(false)
  // Each listing: `{ query, cursor, waiting, ended }`, `waiting` read and not shown yet.
  let listings = null
  let epoch = 0

  /** Reads on in `listing` until it has a thought waiting, or ends. */
  async function fill (listing, valid) {
    while (valid() && !listing.waiting.length && !listing.ended) {
      const page = await useRhizome().list({ ...listing.query, limit: ASKED, include_votes: 1, ...(listing.cursor ? { cursor: listing.cursor } : {}) })
      if (!valid()) return
      listing.cursor = page.next_cursor ?? null
      listing.ended = !listing.cursor || !page.entries.length
      listing.waiting = page.entries.filter(isOwn)
    }
  }

  /** Adds the next page. Never rejects. */
  async function more () {
    if (loading.value || done.value) return
    const started = epoch
    const valid = () => started === epoch
    listings ??= ownQueries().map((query) => ({ query, cursor: null, waiting: [], ended: false }))
    loading.value = true
    error.value = null
    const shown = new Set(entries.value.map((e) => e.id))
    const found = []
    try {
      while (found.length < PAGE) {
        await Promise.all(listings.map((listing) => fill(listing, valid)))
        if (!valid()) return
        const [next] = listings.filter((l) => l.waiting.length).sort((a, b) => when(b.waiting[0].timestamp) - when(a.waiting[0].timestamp))
        if (!next) break
        const entry = next.waiting.shift()
        // One of the person's own private thoughts is in both.
        if (shown.has(entry.id)) continue
        shown.add(entry.id)
        found.push(entry)
      }
    } catch (err) {
      if (!valid()) return
      if (err.kind === 'auth') useSessionStore().expire()
      else error.value = { kind: err.kind, message: err.message }
    }
    const summaries = useVoteSummariesStore()
    for (const entry of found) if (entry.votes) summaries.put(entry, entry.votes)
    entries.value = [...entries.value, ...found]
    done.value = listings.every((l) => l.ended && !l.waiting.length)
    loading.value = false
  }

  /** Counts a reply just staked to one of them. */
  function replied (id) {
    entries.value = entries.value.map((e) => String(e.id) === String(id) ? { ...e, reply_count: (e.reply_count ?? 0) + 1 } : e)
  }

  function reset () {
    epoch++
    listings = null
    entries.value = []
    loading.value = false
    error.value = null
    done.value = false
  }

  /** Reads the list again from its start. */
  function load () {
    reset()
    return more()
  }

  return { entries, loading, error, done, load, more, replied, reset }
})

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'

// The feed's own listing carries each entry's summary (`include_votes`); other
// cards, such as a peer's, ask `/votes` once they are on screen. At most this many requests run at a time.
const CONCURRENCY = 4

const keep = (data) => ({
  original: data.original,
  aggregate: data.aggregate ?? null,
  iris: data.iris ?? null
})

const peerOf = (entry) => (entry?.remote ? entry.peer_id ?? null : null)
export const summaryKey = (entry) => `${peerOf(entry) ?? ''}:${entry?.id}`

/**
 * Vote summaries (`{ original, aggregate, iris }`) for thoughts shown in
 * lists, keyed by `summaryKey(entry)`. `request(entry)` loads one once,
 * queued behind other requests; `put(entry, summary)` records a summary
 * fetched elsewhere (the open thread). A failed load is forgotten, so the
 * next request asks again. `reset()` forgets everything and drops answers
 * still out.
 */
export const useVoteSummariesStore = defineStore('voteSummaries', () => {
  const summaries = ref({})
  let asked = new Set()
  let queue = []
  let running = 0
  let epoch = 0

  function pump () {
    while (running < CONCURRENCY && queue.length) {
      const entry = queue.shift()
      const k = summaryKey(entry)
      const started = epoch
      running++
      useRhizome().votes(entry.id, peerOf(entry) ?? undefined)
        .then((data) => {
          if (started === epoch) summaries.value[k] = keep(data)
        })
        .catch((err) => {
          if (started !== epoch) return
          asked.delete(k)
          if (err?.kind === 'auth') useSessionStore().expire()
        })
        .finally(() => {
          if (started === epoch) running--
          pump()
        })
    }
  }

  function request (entry) {
    if (entry?.id == null) return
    const k = summaryKey(entry)
    if (asked.has(k)) return
    asked.add(k)
    queue.push(entry)
    pump()
  }

  function put (entry, summary) {
    if (entry?.id == null || !summary) return
    const k = summaryKey(entry)
    asked.add(k)
    summaries.value[k] = keep(summary)
  }

  /** Marks `entry`'s summary as being fetched elsewhere, so `request` waits for `put`. */
  function claim (entry) {
    if (entry?.id != null) asked.add(summaryKey(entry))
  }

  /** Undoes `claim` after that fetch failed, so the next `request` asks. */
  function release (entry) {
    if (entry?.id != null && !summaries.value[summaryKey(entry)]) asked.delete(summaryKey(entry))
  }

  const get = (entry) => summaries.value[summaryKey(entry)] ?? null

  function reset () {
    epoch++
    summaries.value = {}
    asked = new Set()
    queue = []
    running = 0
  }

  return { summaries, request, put, get, reset, claim, release }
})

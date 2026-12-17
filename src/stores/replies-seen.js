import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSessionStore } from 'src/stores/session.js'

const PREFIX = 'fourthought-replies-seen:'
// Threads remembered per account; the oldest seen are forgotten first.
const LIMIT = 500

const time = (stamp) => {
  const value = Date.parse(stamp ?? '')
  return Number.isNaN(value) ? null : value
}

/**
 * When the reader last saw each thread's replies, kept in this browser per
 * speaker and node. A thread has new replies when its latest reply came after
 * that, or, for a thread never opened, after the reader first used this
 * (`since`), so replies from before then are not all new at once.
 */
export const useRepliesSeenStore = defineStore('repliesSeen', () => {
  const state = ref(null)
  let loadedFor = null

  function key () {
    const session = useSessionStore()
    const speaker = session.account?.speaker?.speaker_id
    return speaker ? `${PREFIX}${session.nodeUrl}\n${speaker}` : null
  }

  function read () {
    const k = key()
    if (k !== loadedFor) {
      loadedFor = k
      let saved = null
      try { saved = k && JSON.parse(globalThis.localStorage?.getItem(k) ?? 'null') } catch {}
      state.value = saved && typeof saved.seen === 'object' && time(saved.since) !== null
        ? saved
        : { since: new Date().toISOString(), seen: {} }
      if (!saved) write()
    }
    return state.value
  }

  function write () {
    const k = key()
    if (!k || !state.value) return
    try { globalThis.localStorage?.setItem(k, JSON.stringify(state.value)) } catch {}
  }

  /** Whether `entry`'s latest reply (`last_reply_at`) came after the reader last saw it. */
  function isNew (entry) {
    if (!key()) return false
    const { since, seen } = read()
    const reply = time(entry?.last_reply_at)
    if (reply === null || entry.remote) return false
    return reply > (time(seen[String(entry.id)]) ?? time(since))
  }

  /** Starts counting replies as new from now, if this reader has not started already. */
  function start () {
    if (key()) read()
  }

  /** Notes that the reader has seen thread `id`'s replies as of now. */
  function markSeen (id) {
    if (id == null || !key()) return
    const { seen } = read()
    seen[String(id)] = new Date().toISOString()
    const ids = Object.keys(seen)
    if (ids.length > LIMIT) {
      ids.sort((a, b) => time(seen[a]) - time(seen[b]))
      for (const old of ids.slice(0, ids.length - LIMIT)) delete seen[old]
    }
    state.value = { ...state.value, seen: { ...seen } }
    write()
  }

  return { isNew, markSeen, start }
})

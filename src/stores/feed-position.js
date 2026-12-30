import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { useSessionStore } from 'src/stores/session.js'

const PREFIX = 'fourthought-feed-position:'

const time = (stamp) => {
  const value = Date.parse(stamp ?? '')
  return Number.isNaN(value) ? null : value
}
const later = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b))

/**
 * How far the account has read the feed, as times of latest activity (ms),
 * the order the feed is in: `seen` is the newest it has caught up with and
 * only moves forward, `place` is where it last was. The node keeps them for
 * every device (feature `feed_position`); on a node that does not, this
 * browser keeps them per speaker and node.
 */
export const useFeedPositionStore = defineStore('feedPosition', () => {
  const seen = ref(null)
  const place = ref(null)
  let pending = {}
  let sending = null
  let epoch = 0

  function key () {
    const session = useSessionStore()
    const speaker = session.account?.speaker?.speaker_id
    return speaker ? `${PREFIX}${session.nodeUrl}\n${speaker}` : null
  }

  const shared = () => useCapabilitiesStore().supports('feed_position')

  function readHere () {
    try { return JSON.parse(globalThis.localStorage?.getItem(key()) ?? 'null') ?? {} } catch { return {} }
  }

  /** Reads the position afresh. Resolves whether it is known. Never rejects. */
  async function load () {
    const started = epoch
    if (!key()) return false
    try {
      const saved = (await shared()) ? await useRhizome().feedPosition() : readHere()
      if (started !== epoch) return false
      seen.value = later(seen.value, time(saved.seen))
      // A place not sent yet is the newer one.
      if (!('place' in pending)) place.value = time(saved.place)
      return true
    } catch {
      return false
    }
  }

  function save (patch) {
    Object.assign(pending, patch)
    if (!sending) sending = send().finally(() => { sending = null })
    return sending
  }

  // One request at a time; what a failed one held goes with the next.
  async function send () {
    const started = epoch
    while (started === epoch && Object.keys(pending).length) {
      const patch = pending
      try {
        if (await shared()) {
          if (started !== epoch) return
          pending = {}
          await useRhizome().setFeedPosition(patch)
        } else {
          if (started !== epoch) return
          pending = {}
          globalThis.localStorage?.setItem(key(), JSON.stringify({ ...readHere(), ...patch }))
        }
      } catch {
        if (started === epoch) pending = { ...patch, ...pending }
        return
      }
    }
  }

  const stamp = (ms) => new Date(ms).toISOString()

  /** Notes that everything up to `ms` has been caught up with. */
  function see (ms) {
    const at = Math.min(ms, Date.now())
    if (!Number.isFinite(at) || (seen.value !== null && at <= seen.value)) return
    seen.value = at
    return save({ seen: stamp(at) })
  }

  /** Notes that the reader is at the thought last active at `ms`. */
  function leaveAt (ms) {
    if (!Number.isFinite(ms) || ms === place.value) return
    place.value = ms
    return save({ place: stamp(ms) })
  }

  function reset () {
    epoch++
    seen.value = null
    place.value = null
    pending = {}
    sending = null
  }

  return { seen, place, load, see, leaveAt, reset }
})

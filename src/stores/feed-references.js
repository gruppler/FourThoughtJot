import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { useFeedStore } from 'src/stores/feed.js'
import { citedIds } from 'src/utils/cited.js'

const BATCH = 50
const key = (id) => String(id)

/**
 * The thoughts the feed's cards cite, read once each for the source shown
 * (a peer, or this node, whose list may hold peers' thoughts too): `{ entry }`, or `{ unavailable, reason }`. A thought
 * already in the feed is used as it is; one that failed on the network is
 * asked for again next time.
 */
export const useFeedReferencesStore = defineStore('feedReferences', () => {
  const references = ref({})
  let requested = new Set()
  let source = null

  function forSource (peer) {
    if (peer === source) return
    source = peer
    references.value = {}
    requested = new Set()
  }

  function inFeed (id, peer) {
    const entry = useFeedStore().byId[key(id)]
    return entry && (peer ? entry.remote && entry.peer_id === peer : !entry.remote) ? entry : null
  }

  /** Reads what `entries` cite that is not read yet. Never rejects. */
  async function read (entries, peer = null) {
    forSource(peer)
    const asked = requested
    const current = () => asked === requested
    // Unread ids, by the node to ask: a list of everyone's holds thoughts of several.
    const unread = new Map()
    // What each cites, and what each reply answers (a person's feed shows replies).
    for (const entry of entries) {
      const from = peer ?? (entry.remote ? entry.peer_id : null)
      for (const id of [...(entry.references ?? []), ...(entry.reply_to != null ? [entry.reply_to] : [])]) {
        if (requested.has(key(id))) continue
        requested.add(key(id))
        const have = inFeed(id, from)
        if (have) references.value[key(id)] = { entry: have }
        else unread.set(from, [...(unread.get(from) ?? []), id])
      }
    }
    if (!unread.size) return
    const batch = await useCapabilitiesStore().supports('references_batch')
    if (!current()) return
    const size = batch ? BATCH : 1
    const chunks = [...unread].flatMap(([from, wanted]) =>
      Array.from({ length: Math.ceil(wanted.length / size) }, (_, i) => ({ from, chunk: wanted.slice(i * size, (i + 1) * size) })))
    for (const { from, chunk } of chunks) {
      try {
        if (batch) {
          const data = await useRhizome().references(chunk, from ?? undefined)
          if (!current()) return
          for (const id of chunk) {
            const entry = data.entries?.[key(id)]
            references.value[key(id)] = entry ? { entry } : { unavailable: true, reason: data.unavailable?.[key(id)] ?? '' }
          }
        } else {
          const [id] = chunk
          const data = await useRhizome().reference(id, from ?? undefined)
          if (current()) references.value[key(id)] = { entry: data.entry }
        }
      } catch (err) {
        if (err.kind === 'auth') useSessionStore().expire()
        if (!current()) return
        if (batch || err.kind === 'network') for (const id of chunk) asked.delete(key(id))
        else references.value[key(chunk[0])] = { unavailable: true, reason: err.message || '' }
      }
    }
  }

  /** The thought a reply answers, as `of` gives each reference; null for a thought that starts a thread. */
  function parentOf (entry) {
    if (entry.reply_to == null) return null
    const got = references.value[key(entry.reply_to)]
    return got?.entry || got?.unavailable ? { id: entry.reply_to, ...got } : { id: entry.reply_to, loading: true }
  }

  /** What a card shows for each thought `entry` cites: read, unavailable, or still loading. */
  function of (entry) {
    return citedIds(entry).map((id) => {
      const got = references.value[key(id)]
      return got?.entry || got?.unavailable ? { id, ...got } : { id, loading: true }
    })
  }

  /** A cited thought already read for `peer`'s feed (null for this node), or null. */
  function entryFor (id, peer = null) {
    return source === peer ? references.value[key(id)]?.entry ?? null : null
  }

  function reset () {
    source = null
    references.value = {}
    requested = new Set()
  }

  return { references, read, of, parentOf, entryFor, reset }
})

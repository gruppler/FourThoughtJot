import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { readReferences } from 'src/services/rhizome/reference-batches.js'
import { useSessionStore } from 'src/stores/session.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { useFeedStore } from 'src/stores/feed.js'
import { citedIds } from 'src/utils/cited.js'

const key = (id) => String(id)

/**
 * The thoughts the feed's cards cite, read once each for the source shown
 * (a peer, or this node, whose list may hold peers' thoughts too): `{ entry }`, or `{ unavailable, reason }`. A thought
 * already in the feed is used as it is; one that failed on the network, or
 * that the node kept putting off, is asked for again next time.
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
    for (const [from, wanted] of unread) {
      if (batch) {
        await readReferences(wanted, from ?? undefined, {
          current,
          take: (id, result) => { references.value[key(id)] = result },
          putOff: (ids, err) => {
            if (err?.kind === 'auth') useSessionStore().expire()
            for (const id of ids) {
              asked.delete(key(id))
              if (!err && current()) references.value[key(id)] = { unavailable: true, reason: '' }
            }
          }
        })
      } else await readEach(wanted, from, asked, current)
      if (!current()) return
    }
  }

  async function readEach (ids, from, asked, current) {
    for (const id of ids) {
      try {
        const data = await useRhizome().reference(id, from ?? undefined)
        if (current()) references.value[key(id)] = { entry: data.entry }
      } catch (err) {
        if (err.kind === 'auth') useSessionStore().expire()
        if (!current()) return
        if (err.kind === 'network') asked.delete(key(id))
        else references.value[key(id)] = { unavailable: true, reason: err.message || '' }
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

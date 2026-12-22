import { ref, watch } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'

/** How many referring thoughts are asked of this node and of each peer. */
export const CITED_BY_LIMIT = 50

const stakeOf = (entry) => String(entry.stake_id ?? entry.id)

/**
 * The thoughts that refer to another, newest first, leaving out votes and the
 * thought itself: this node's, from the listing's `reference_id` filter, and
 * each peer's, asked by the thought's portable stake id. A peer's are marked
 * `remote` with its `peer_id`, and only those whose references name the stake
 * are kept, so a peer that ignores the filter adds nothing. A thought found
 * twice (a peer's, kept here too) is listed once.
 *
 * `source` gives `{ id, stake, peers, version }`: `id` for this node's listing
 * (a peer's thought is named by its stake id there), `stake` for the peers'
 * (none asks no peer), the peers' node ids, and a `version` whose change asks
 * again. A newer question drops the answer to an older one; a failure lists
 * none from that node.
 */
export function useCitedBy (source) {
  const entries = ref([])
  let asked = 0

  async function local (id) {
    if (id == null) return []
    try {
      const { entries: found } = await useRhizome().list({ reference_id: id, limit: CITED_BY_LIMIT })
      return found ?? []
    } catch {
      return []
    }
  }

  async function fromPeer (node, stake) {
    try {
      const { entries: found } = await useRhizome().peerSearch(node, { reference_id: stake, limit: CITED_BY_LIMIT })
      return (found ?? [])
        .filter((entry) => (entry.references ?? []).map(String).includes(stake))
        .map((entry) => ({ ...entry, id: entry.stake_id ?? entry.id, remote: true, peer_id: node }))
    } catch {
      return []
    }
  }

  async function load ({ id, stake, peers = [] }) {
    const started = ++asked
    if (id == null && stake == null) {
      entries.value = []
      return
    }
    const lists = await Promise.all([local(id), ...(stake ? peers.map((node) => fromPeer(node, String(stake))) : [])])
    if (started !== asked) return
    const self = new Set([id, stake].filter((value) => value != null).map(String))
    const seen = new Set()
    entries.value = lists.flat()
      .filter((entry) => {
        const key = stakeOf(entry)
        if (entry.assessment_of != null || self.has(String(entry.id)) || self.has(key) || seen.has(key)) return false
        seen.add(key)
        return true
      })
      .sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')))
  }

  watch(() => {
    const { id, stake, peers, version } = source()
    return JSON.stringify([id ?? null, stake ?? null, peers ?? [], version ?? null])
  }, () => load(source()), { immediate: true })

  return { entries }
}

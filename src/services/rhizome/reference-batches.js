import { useRhizome } from './index.js'

const BATCH = 50
/** How long to wait before asking again when a node answered none of a batch. */
export const PAUSE_MS = 2000
/** How many times in a row a node may answer none of a batch before it is left for later. */
export const MAX_IDLE = 3

// A node asks others for only so many thoughts per request (10 in Rhizome), and
// says this of the rest. It has no code of its own, only these words.
const postponed = (reason) => /retry later/i.test(reason ?? '')
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Reads the thoughts `ids` in batches (feature `references_batch`), asking
 * again for those the node put off until it has answered for each. `take(id,
 * result)` gets `{ entry }` or `{ unavailable, reason }` as answers come.
 * `putOff(ids, err)` gets those to ask for again another time: a batch that
 * failed, with its error, or what the node kept putting off, without one.
 * Stops as soon as `current()` is false. Never rejects.
 */
export async function readReferences (ids, peer, { current, take, putOff }) {
  let left = [...ids]
  let idle = 0
  while (left.length) {
    const chunk = left.slice(0, BATCH)
    const rest = left.slice(BATCH)
    let data
    try {
      data = await useRhizome().references(chunk, peer)
    } catch (err) {
      putOff(chunk, err)
      if (!current()) return
      left = rest
      continue
    }
    if (!current()) return
    const later = []
    for (const id of chunk) {
      const entry = data.entries?.[String(id)]
      const reason = data.unavailable?.[String(id)] ?? ''
      if (entry) take(id, { entry })
      else if (postponed(reason)) later.push(id)
      else take(id, { unavailable: true, reason })
    }
    if (later.length < chunk.length) {
      idle = 0
      left = [...rest, ...later]
      continue
    }
    if (++idle >= MAX_IDLE) {
      putOff([...later, ...rest])
      return
    }
    // One slow thought can use up the node's time for all: the next goes first.
    left = [...later.slice(1), later[0], ...rest]
    await pause(PAUSE_MS)
    if (!current()) return
  }
}

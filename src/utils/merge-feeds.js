/** When a thought counts in the feed (ms): its thread's latest activity where the node says, else its own time. */
export const activityOf = (entry) => {
  // Safari takes no more than milliseconds.
  const time = Date.parse(String(entry.last_activity ?? entry.timestamp ?? '').replace(/(\.\d{3})\d+/, '$1'))
  return Number.isNaN(time) ? -Infinity : time
}

/** What names a thought on every node that holds a copy of it. */
export const stakeOf = (entry) => String(entry.stake_id ?? entry.id)

/**
 * Takes thoughts from several lists, each newest first, as one such list.
 * `sources` are `{ entries, more }`, this node's first; `seen` holds the
 * `stakeOf` of thoughts already taken. It stops where a list with `more` to
 * read runs out, as what follows there may be newer than the others' next.
 * A thought in several lists is taken once: this node's copy, else the one
 * from the node it was staked on (`origin_node_id`), else the first met.
 * Returns `{ entries, sources, seen }`, with what is left of each list.
 */
export function mergeFeeds (sources, seen = []) {
  const taken = new Set(seen)
  const entries = []
  const left = sources.map((source) => [...source.entries])
  for (;;) {
    for (const list of left) while (list.length && taken.has(stakeOf(list[0]))) list.shift()
    if (left.some((list, i) => !list.length && sources[i].more)) break
    let next = null
    for (const list of left) if (list.length && (!next || activityOf(list[0]) > activityOf(next))) next = list[0]
    if (!next) break
    const stake = stakeOf(next)
    const copies = left.flatMap((list) => list.find((entry) => stakeOf(entry) === stake) ?? [])
    entries.push(copies.find((entry) => !entry.remote) ?? copies.find((entry) => entry.origin_node_id === entry.peer_id) ?? next)
    taken.add(stake)
  }
  return {
    entries,
    sources: sources.map((source, i) => ({ ...source, entries: left[i].filter((entry) => !taken.has(stakeOf(entry))) })),
    seen: [...taken]
  }
}

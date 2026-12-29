import { DEFAULT_FILTERS } from 'src/stores/feed.js'
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from 'src/constants/fourthought.js'

const one = (value) => (Array.isArray(value) ? value[0] : value) ?? ''
const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (value) => (DAY.test(one(value)) ? one(value) : '')
const pick = (value, allowed) => (allowed.includes(one(value)) ? one(value) : '')

/**
 * The feed filters a route query names, every other filter at its default.
 * `?source=mine`, `?source=node`, `?peer=<node id>`, `?speaker=<speaker id>&name=<label>`,
 * `?group=<group id>`, `?from=` and `?to=` (YYYY-MM-DD), and `q`, `type`,
 * `domain`, `tier`. Unknown values fall back to defaults.
 */
export function filtersFromQuery (query = {}) {
  const peer = one(query.peer)
  const speaker = String(one(query.speaker))
  const group = !peer && !speaker && String(one(query.group)).startsWith('group:') ? String(one(query.group)) : ''
  return {
    ...DEFAULT_FILTERS,
    q: String(one(query.q)),
    type: pick(query.type, ALLOWED_TYPES),
    domain: pick(query.domain, ALLOWED_DOMAINS),
    tier: pick(query.tier, ALLOWED_TIERS),
    source: peer ? { peer: String(peer) } : (['mine', 'node'].includes(one(query.source)) && !speaker && !group ? one(query.source) : 'all'),
    speaker,
    speakerName: speaker ? String(one(query.name)) : '',
    dateStart: day(query.from),
    dateEnd: day(query.to),
    group
  }
}

/** The route query for `filters`, leaving defaults out; the inverse of `filtersFromQuery`. */
export function queryFromFilters (filters) {
  const query = {}
  for (const key of ['q', 'type', 'domain', 'tier']) if (filters[key]) query[key] = filters[key]
  if (filters.source?.peer) query.peer = filters.source.peer
  else if (['mine', 'node'].includes(filters.source)) query.source = filters.source
  if (filters.source !== 'mine' && filters.speaker) {
    query.speaker = filters.speaker
    if (filters.speakerName) query.name = filters.speakerName
  } else if (filters.group && !filters.source?.peer) query.group = filters.group
  if (filters.dateStart) query.from = filters.dateStart
  if (filters.dateEnd) query.to = filters.dateEnd
  return query
}

/** Whether two filter sets ask for the same feed. */
export const sameFilters = (a, b) => JSON.stringify(queryFromFilters(a)) === JSON.stringify(queryFromFilters(b))

/**
 * The feed route that shows one speaker's thoughts: on this node, or on the
 * peer `peer` (a node id) when given.
 */
export function speakerFeedRoute (speaker, name = '', peer = '') {
  const source = peer ? { peer: String(peer) } : 'all'
  return { path: '/', query: queryFromFilters({ ...DEFAULT_FILTERS, source, speaker: String(speaker), speakerName: name }) }
}

/**
 * The feed route that shows `entry`'s speaker's thoughts, on the peer that
 * served it for a peer's thought (by the id that peer keeps for them).
 */
export function speakerRoute (entry, name = '') {
  const id = entry?.remote ? entry.local_speaker_id || entry.speaker_id : entry?.speaker_id
  if (!id || (entry.remote && !entry.peer_id)) return null
  return speakerFeedRoute(id, name, entry.remote ? entry.peer_id : '')
}

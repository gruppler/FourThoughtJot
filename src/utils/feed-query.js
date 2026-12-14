import { DEFAULT_FILTERS } from 'src/stores/feed.js'
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from 'src/constants/fourthought.js'

const one = (value) => (Array.isArray(value) ? value[0] : value) ?? ''
const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (value) => (DAY.test(one(value)) ? one(value) : '')
const pick = (value, allowed) => (allowed.includes(one(value)) ? one(value) : '')

/**
 * The feed filters a route query names, every other filter at its default.
 * `?source=mine`, `?peer=<node id>`, `?speaker=<speaker id>&name=<label>`,
 * `?group=<group id>`, `?from=` and `?to=` (YYYY-MM-DD), and `q`, `type`,
 * `domain`, `tier`. Unknown values fall back to defaults.
 */
export function filtersFromQuery (query = {}) {
  const peer = one(query.peer)
  const speaker = peer ? '' : String(one(query.speaker))
  const group = !peer && !speaker && String(one(query.group)).startsWith('group:') ? String(one(query.group)) : ''
  return {
    ...DEFAULT_FILTERS,
    q: String(one(query.q)),
    type: pick(query.type, ALLOWED_TYPES),
    domain: pick(query.domain, ALLOWED_DOMAINS),
    tier: pick(query.tier, ALLOWED_TIERS),
    source: peer ? { peer: String(peer) } : (one(query.source) === 'mine' && !speaker && !group ? 'mine' : 'all'),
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
  else if (filters.source === 'mine') query.source = 'mine'
  else if (filters.speaker) {
    query.speaker = filters.speaker
    if (filters.speakerName) query.name = filters.speakerName
  } else if (filters.group) query.group = filters.group
  if (filters.dateStart) query.from = filters.dateStart
  if (filters.dateEnd) query.to = filters.dateEnd
  return query
}

/** Whether two filter sets ask for the same feed. */
export const sameFilters = (a, b) => JSON.stringify(queryFromFilters(a)) === JSON.stringify(queryFromFilters(b))

/** The feed route that shows `entry`'s speaker's thoughts, or null for a peer's thought. */
export function speakerRoute (entry, name = '') {
  if (!entry?.speaker_id || entry.remote) return null
  return { path: '/', query: queryFromFilters({ ...DEFAULT_FILTERS, speaker: String(entry.speaker_id), speakerName: name }) }
}

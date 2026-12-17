import { describe, expect, it } from 'vitest'
import { DEFAULT_FILTERS } from 'src/stores/feed.js'
import { filtersFromQuery, queryFromFilters, sameFilters, speakerRoute } from 'src/utils/feed-query.js'

describe('feed query', () => {
  it.each([
    [{}, {}],
    [{ q: 'river', type: 'question', domain: 'health', tier: 'local' }, { q: 'river', type: 'question', domain: 'health', tier: 'local' }],
    [{ source: 'mine' }, { source: 'mine' }],
    [{ peer: 'peer-1' }, { peer: 'peer-1' }],
    [{ speaker: 'spk-reader', name: 'Reader' }, { speaker: 'spk-reader', name: 'Reader' }],
    [{ type: 'nonsense', tier: 'cosmic' }, {}],
    [{ speaker: 'spk', source: 'mine' }, { speaker: 'spk' }],
    [{ peer: 'p', speaker: 'spk', name: 'S' }, { peer: 'p', speaker: 'spk', name: 'S' }],
    [{ peer: 'p', group: 'group:a' }, { peer: 'p' }],
    [{ q: ['a', 'b'] }, { q: 'a' }]
  ])('%j round-trips to %j', (query, expected) => {
    expect(queryFromFilters(filtersFromQuery(query))).toEqual(expected)
  })

  it('reads filters with every unnamed one at its default', () => {
    expect(filtersFromQuery({ peer: 'peer-1' })).toEqual({ ...DEFAULT_FILTERS, source: { peer: 'peer-1' } })
    expect(filtersFromQuery({ speaker: 'spk', name: 'S' })).toEqual({ ...DEFAULT_FILTERS, speaker: 'spk', speakerName: 'S' })
  })

  it('compares filters by the feed they ask for', () => {
    expect(sameFilters(DEFAULT_FILTERS, { ...DEFAULT_FILTERS })).toBe(true)
    expect(sameFilters(DEFAULT_FILTERS, { ...DEFAULT_FILTERS, speaker: 'x' })).toBe(false)
  })

  it('links a speaker to their feed, on their peer for a peer\'s thought', () => {
    expect(speakerRoute({ speaker_id: 'spk-reader' }, 'Reader')).toEqual({ path: '/', query: { speaker: 'spk-reader', name: 'Reader' } })
    expect(speakerRoute({ remote: true, peer_id: 'p', speaker_id: 'spk-peer' }, 'Pat'))
      .toEqual({ path: '/', query: { peer: 'p', speaker: 'spk-peer', name: 'Pat' } })
    // A thought the peer keeps from a third node: the peer's own id for its speaker.
    expect(speakerRoute({ remote: true, peer_id: 'p', speaker_id: 'spk-far', local_speaker_id: 'spk-kept' }).query)
      .toEqual({ peer: 'p', speaker: 'spk-kept' })
    expect(speakerRoute({ speaker_id: 'spk-peer', remote: true })).toBeNull()
    expect(speakerRoute({})).toBeNull()
  })
})

describe('timeline and group in the URL', () => {
  it('round-trips the days and a group', async () => {
    const { filtersFromQuery, queryFromFilters } = await import('src/utils/feed-query.js')
    const filters = filtersFromQuery({ from: '2026-12-03', to: '2026-12-08', group: 'group:a-b' })
    expect(filters).toMatchObject({ dateStart: '2026-12-03', dateEnd: '2026-12-08', group: 'group:a-b', source: 'all' })
    expect(queryFromFilters(filters)).toEqual({ group: 'group:a-b', from: '2026-12-03', to: '2026-12-08' })
  })

  it('drops malformed days and a group beside a speaker or peer', async () => {
    const { filtersFromQuery } = await import('src/utils/feed-query.js')
    expect(filtersFromQuery({ from: '3 Dec', to: '2026-12-8' })).toMatchObject({ dateStart: '', dateEnd: '' })
    expect(filtersFromQuery({ group: 'group:x', speaker: 'spk' }).group).toBe('')
    expect(filtersFromQuery({ group: 'group:x', peer: 'p' }).group).toBe('')
    expect(filtersFromQuery({ group: 'friends' }).group).toBe('')
  })
})

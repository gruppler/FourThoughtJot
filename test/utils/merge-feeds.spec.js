import { describe, expect, it } from 'vitest'
import { mergeFeeds } from 'src/utils/merge-feeds.js'

const here = (id, timestamp, more = {}) => ({ id, stake_id: `s${id}`, timestamp, ...more })
const there = (id, timestamp, more = {}) => ({ id: `s${id}`, stake_id: `s${id}`, timestamp, remote: true, peer_id: 'p', ...more })
const ids = (entries) => entries.map((entry) => entry.id)

describe('mergeFeeds', () => {
  it('puts lists together newest first, by activity where it is known, whatever the time zone', () => {
    const { entries } = mergeFeeds([
      { entries: [here(1, '2026-01-01T00:00:00Z', { last_activity: '2026-01-09T00:00:00.123456Z' }), here(2, '2026-01-05T00:00:00Z')] },
      { entries: [there(3, '2026-01-05T01:00:00+02:00'), there(4, '2026-01-04T00:00:00Z'), there(5)] }
    ])
    expect(ids(entries)).toEqual([1, 2, 's3', 's4', 's5'])
  })

  it('stops where a list with more to read runs out, and goes on from there', () => {
    const first = mergeFeeds([
      { entries: [here(1, '2026-01-09'), here(2, '2026-01-01')], more: false },
      { entries: [there(3, '2026-01-05')], more: true }
    ])
    expect(ids(first.entries)).toEqual([1, 's3'])
    expect(first.sources.map((source) => ids(source.entries))).toEqual([[2], []])
    const second = mergeFeeds([first.sources[0], { entries: [there(3, '2026-01-05'), there(4, '2026-01-04')], more: false }], first.seen)
    expect(ids(second.entries)).toEqual(['s4', 2])
  })

  it("shows a thought once: this node's copy, else its own node's", () => {
    const { entries } = mergeFeeds([
      { entries: [here(1, '2026-01-01')] },
      { entries: [there(2, '2026-01-03', { peer_id: 'a', origin_node_id: 'b' }), there(1, '2026-01-02', { peer_id: 'a' })] },
      { entries: [there(2, '2026-01-03', { peer_id: 'b', origin_node_id: 'b' })] }
    ])
    expect(entries.map((entry) => [entry.id, entry.peer_id])).toEqual([['s2', 'b'], [1, undefined]])
  })
})

import { describe, expect, it } from 'vitest'
import { relativeTime } from 'src/utils/relative-time.js'

const NOW = Date.parse('2026-12-05T12:00:00Z')

describe('relativeTime', () => {
  it.each([
    ['2026-12-05T12:00:00Z', 'now'],
    ['2026-12-05T11:59:30Z', '30 seconds ago'],
    ['2026-12-05T11:55:00Z', '5 minutes ago'],
    ['2026-12-05T09:00:00Z', '3 hours ago'],
    ['2026-12-04T12:00:00Z', 'yesterday'],
    ['2026-11-20T12:00:00Z', '2 weeks ago'],
    ['2026-09-05T12:00:00Z', '3 months ago'],
    ['2024-12-05T12:00:00Z', '2 years ago'],
    ['2026-12-05T12:10:00Z', 'in 10 minutes']
  ])('%s → %s', (timestamp, expected) => {
    expect(relativeTime(timestamp, 'en-US', NOW)).toBe(expected)
  })

  it('defaults to the current time', () => {
    expect(relativeTime(new Date().toISOString(), 'en-US')).toBe('now')
  })

  it.each([undefined, null, '', 'not a date'])('is empty for %j', (timestamp) => {
    expect(relativeTime(timestamp, 'en-US', NOW)).toBe('')
  })
})

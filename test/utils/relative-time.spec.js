import { describe, expect, it } from 'vitest'
import { relativeTime } from 'src/utils/relative-time.js'

const NOW = Date.parse('2026-12-05T12:00:00Z')

describe('relativeTime', () => {
  it.each([
    ['2026-12-05T12:00:00Z', 'now'],
    ['2026-12-05T11:59:30Z', 'now'],
    ['2026-12-05T11:55:00Z', '5 minutes ago'],
    ['2026-12-05T09:00:00Z', '3 hours ago'],
    ['2026-12-04T12:00:00Z', 'yesterday'],
    ['2026-11-20T12:00:00Z', '2 weeks ago'],
    ['2026-09-05T12:00:00Z', '3 months ago'],
    ['2024-12-05T12:00:00Z', '2 years ago'],
    ['2026-12-05T12:10:00Z', 'in 10 minutes'],
    ['2026-12-05T10:30:00Z', '1 hour ago'],
    ['2026-12-05T11:00:01Z', '59 minutes ago'],
    ['2026-12-05T11:00:00Z', '1 hour ago'],
    ['2026-12-05T11:59:00Z', '1 minute ago'],
    ['2026-12-05T11:58:01Z', '1 minute ago'],
    ['2026-12-05T11:59:01Z', 'now'],
    ['2026-12-05T12:00:45Z', 'now'],
    ['2026-12-04T12:00:01Z', '23 hours ago'],
    ['2026-12-03T00:00:00Z', '2 days ago'],
    ['2026-11-28T12:00:01Z', '6 days ago'],
    ['2025-12-05T12:00:01Z', '12 months ago'],
    ['2025-12-05T12:00:00Z', 'last year'],
    ['2026-12-05T13:30:00Z', 'in 1 hour']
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

describe('formatTimestamp', () => {
  it('formats the full date and time in the given locale, defaulting to the browser\'s', async () => {
    const { formatTimestamp } = await import('src/utils/relative-time.js')
    const iso = '2026-12-05T11:55:00Z'
    const expected = (locales) => new Intl.DateTimeFormat(locales, { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso))
    expect(formatTimestamp(iso)).toBe(expected(undefined))
    expect(formatTimestamp(iso, 'de-DE')).toBe(expected('de-DE'))
    expect(formatTimestamp(iso, 'de-DE')).not.toBe(formatTimestamp(iso, 'en-US'))
  })

  it('keeps a value that is not a date', async () => {
    const { formatTimestamp } = await import('src/utils/relative-time.js')
    expect(formatTimestamp('soon')).toBe('soon')
    expect(formatTimestamp(undefined)).toBe('')
  })
})

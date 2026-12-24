const UNITS = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60]
]

/**
 * `timestamp` relative to `now` in `locale`, such as "5 minutes ago" or
 * "yesterday", as the whole count of the largest unit that fits; "now" within
 * a minute either way; an empty string for a missing or unparseable timestamp.
 */
export function relativeTime (timestamp, locale, now = Date.now()) {
  const time = timestamp ? Date.parse(timestamp) : NaN
  if (Number.isNaN(time)) return ''
  const seconds = Math.round((time - now) / 1000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const [unit, size] = UNITS.find(([, size]) => Math.abs(seconds) >= size) ?? []
  if (!unit) return format.format(0, 'second')
  // Truncated toward zero, so 90 minutes reads "1 hour ago".
  return format.format(Math.trunc(seconds / size), unit)
}

/**
 * `timestamp` as a full date and time in the browser's preferred locale and
 * format (no locale passed, so Intl uses the browser's own). Falls back to
 * the raw value when it is not a date.
 */
export function formatTimestamp (timestamp, locales = undefined) {
  const date = new Date(timestamp)
  if (timestamp == null || Number.isNaN(date.getTime())) return timestamp ?? ''
  return new Intl.DateTimeFormat(locales, { dateStyle: 'full', timeStyle: 'short' }).format(date)
}

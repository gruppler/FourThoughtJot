const UNITS = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1]
]

/**
 * `timestamp` relative to `now` in `locale`, such as "5 minutes ago" or
 * "yesterday", as the whole count of the largest unit that fits; an empty
 * string for a missing or unparseable timestamp.
 */
export function relativeTime (timestamp, locale, now = Date.now()) {
  const time = timestamp ? Date.parse(timestamp) : NaN
  if (Number.isNaN(time)) return ''
  const seconds = Math.round((time - now) / 1000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const [unit, size] = UNITS.find(([, size]) => Math.abs(seconds) >= size) ?? UNITS.at(-1)
  // Truncated toward zero, so 90 minutes reads "1 hour ago".
  return format.format(Math.trunc(seconds / size), unit)
}

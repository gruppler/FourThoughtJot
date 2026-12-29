const DAY = 24 * 3600 * 1000
// Suggested from this many days with records.
const FIRST_REPORT_DAYS = 3
const FIRST_STORY_DAYS = 7
const FRESH_REPORT_DAYS = 2
const FRESH_STORY = { days: 30, reports: 2 }
const STORY_QUIET_DAYS = 14
const MAX_DUE = 3
const READINGS = ['statement', 'reflection']

/**
 * The instant of a time stamp, in milliseconds, or NaN. Self-Health writes
 * readings in local time without a zone, thoughts carry one, and a date alone
 * is that day here (`Date.parse` would take it as UTC).
 */
export function when (stamp) {
  if (typeof stamp !== 'string') return NaN
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(stamp.trim())
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime()
  return Date.parse(stamp.trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'))
}

/** The local day of an instant, as `YYYY-MM-DD`. */
export function dayOf (time) {
  const d = new Date(time)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

/** The last instant of the local day `time` is in. */
const endOfDay = (time) => new Date(time).setHours(23, 59, 59, 999)

/** `value` as a finite number, or null. */
export function numeric (value) {
  if (typeof value === 'string' ? !value.trim() : typeof value !== 'number') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

const daysOf = (stamps) => new Set(stamps.map(dayOf)).size
const isReading = (entry) => READINGS.includes(entry.type) && numeric(entry.value) !== null

/** What the Doctor's last report asks to be measured that has not been since: `[{ tag, reasoning }]`. */
export function openQuestions (report, entries) {
  const asked = when(report?.metadata?.timestamp)
  const seen = new Set(entries.filter((e) => isReading(e) && when(e.timestamp) > asked).map((e) => e.tag))
  return (report?.report?.questions ?? []).flatMap(({ tag, reasoning }) => {
    if (typeof tag !== 'string' || !tag || seen.has(tag)) return []
    seen.add(tag)
    return [{ tag, reasoning: reasoning ?? '' }]
  })
}

/** A pair kept as JSON text (or already a list), or null. */
function pair (value) {
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(list) && list.length === 2 ? list : null
  } catch {
    return null
  }
}

/** A prediction's entry, read: `{ id, action, outcome, amount, change, made, due, reasoning }`, or null if it is not one. */
export function readPrediction (entry) {
  if (entry.type !== 'prediction') return null
  const tags = pair(entry.tag)
  const values = pair(entry.value)?.map(numeric)
  const made = when(entry.timestamp)
  const due = when(entry.evaluate_at)
  if (!tags || !values || values.includes(null) || Number.isNaN(made) || Number.isNaN(due)) return null
  return { id: entry.id, action: tags[0], outcome: tags[1], amount: values[0], change: values[1], made, due, reasoning: entry.reasoning ?? '' }
}

/** A correlation's entry, read: `{ id, tags, r, reasoning }`, or null if it is not one. */
export function readCorrelation (entry) {
  const tags = pair(entry.tag)
  const r = numeric(entry.r)
  return tags && r !== null ? { id: entry.id, tags, r, reasoning: entry.reasoning ?? '' } : null
}

/**
 * Whether `tag` had a reading by `time` for a change to be measured from.
 * `readings` may lack the oldest: where `definitions` count more, it is taken
 * to have had one.
 */
function measuredBy (tag, time, readings, definitions) {
  const own = readings.filter((e) => e.tag === tag && isReading(e))
  return own.some((e) => when(e.timestamp) <= time) || (definitions.find((d) => d.tag === tag)?.reading_count ?? 0) > own.length
}

/**
 * The predictions to check, newest first, a few at a time: their day has come,
 * they have no answer yet, and there is something to compare. The Doctor may
 * predict about what the person never measured, or for the very day it does.
 */
export function duePredictions (entries, answered, now, readings, definitions) {
  return entries.map(readPrediction)
    .filter((p) => p && p.due <= now && dayOf(p.due) > dayOf(p.made) && !answered.includes(p.id) &&
      measuredBy(p.outcome, p.made, readings, definitions))
    .sort((a, b) => b.due - a.due || b.made - a.made)
    .slice(0, MAX_DUE)
}

/** One day's readings as one number, only where Self-Health says how they combine; else null. */
function dayValue (points) {
  if (points.length === 1) return points[0].value
  const [how, ...others] = new Set(points.map((p) => p.chart?.aggregation ?? 'none'))
  if (others.length) return null
  const values = points.map((p) => p.value)
  const sum = values.reduce((a, b) => a + b, 0)
  if (how === 'sum') return sum
  if (how === 'mean') return sum / values.length
  if (how === 'latest') return values.at(-1)
  if (how === 'max') return Math.max(...values)
  return null
}

/**
 * What happened to a prediction: `{ before, after, change, at, days, average }`.
 * The outcome's last reading by when it was made and by its day, or the first
 * one after that day (`at` is when; null where missing), and on how many days the action was
 * logged in between, with its daily average where that can be known. Says
 * nothing of right or wrong. Points are oldest first.
 */
export function compare (prediction, outcomePoints, actionPoints) {
  const end = endOfDay(prediction.due)
  const by = (time) => outcomePoints.filter((p) => when(p.timestamp) <= time).at(-1) ?? null
  const before = by(prediction.made)
  const last = by(end)
  const after = last && last !== before ? last : outcomePoints.find((p) => when(p.timestamp) > end) ?? null
  const days = new Map()
  for (const point of actionPoints) {
    const time = when(point.timestamp)
    if (time > prediction.made && time <= end) days.set(dayOf(time), [...(days.get(dayOf(time)) ?? []), point])
  }
  const values = [...days.values()].map(dayValue)
  return {
    before: before?.value ?? null,
    after: after?.value ?? null,
    change: before && after ? after.value - before.value : null,
    at: after ? when(after.timestamp) : null,
    days: days.size,
    average: values.length && !values.includes(null) ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
}

/**
 * The proposal that records the reading a person just typed, out of the
 * Nurse's proposals before and after its run: the only new reading, if it is
 * of `tag` and `value`; or, when there is no new one, the same reading already
 * waiting since today. Null for anything else, which the person must see.
 */
export function matchingReading (before, after, tag, value, now) {
  const same = (e) => e.payload?.tag === tag && numeric(e.payload.value) === numeric(value)
  const known = new Set(before.map((e) => e.id))
  const fresh = after.filter((e) => e.kind === 'trackable' && !known.has(e.id))
  if (fresh.length) return fresh.length === 1 && same(fresh[0]) ? fresh[0] : null
  return after.find((e) => e.kind === 'trackable' && e.status === 'pending' && same(e) && dayOf(when(e.created_at)) === dayOf(now)) ?? null
}

/**
 * The one thing to suggest next, `{ kind, days }`, or null. `facts`:
 * `draft` (a story waits for review), `run` (the agent at work), `reports`
 * (their times), `records` (the times of readings and own thoughts), `story`
 * (whether the approved one has text), `storyAt` (when it was written), and
 * `storyTried` (when one was last asked for or dismissed). Times are instants;
 * a missing one is null.
 */
export function nextStep ({ draft, run, reports, records, story, storyAt, storyTried }, now) {
  if (draft) return { kind: 'draft' }
  if (run) return { kind: 'run', agent: run }
  const days = daysOf(records)
  const last = reports.length ? Math.max(...reports) : null
  if (last === null) return days >= FIRST_REPORT_DAYS ? { kind: 'doctor', days } : null
  const quiet = storyTried !== null && now - storyTried < STORY_QUIET_DAYS * DAY
  if (!story && !quiet && days >= FIRST_STORY_DAYS) return { kind: 'story', days }
  const since = daysOf(records.filter((time) => time > last))
  if (since >= FRESH_REPORT_DAYS) return { kind: 'doctor-again', days: since }
  if (story && !quiet && storyAt !== null && now - storyAt >= FRESH_STORY.days * DAY &&
      reports.filter((time) => time > storyAt).length >= FRESH_STORY.reports) return { kind: 'story-again' }
  return null
}

/** The things with readings, most recently measured first: each definition with its `latest` `{ value, timestamp }` and `count`. */
export function trends (definitions, entries) {
  const latest = new Map()
  for (const entry of entries) {
    if (!isReading(entry)) continue
    const time = when(entry.timestamp)
    if (!(latest.get(entry.tag)?.time >= time)) latest.set(entry.tag, { value: numeric(entry.value), timestamp: entry.timestamp, time })
  }
  return definitions
    .filter((d) => d.reading_count > 0)
    .map((d) => ({ ...d, count: d.reading_count, latest: latest.get(d.tag) ?? null }))
    .sort((a, b) => (b.latest?.time ?? 0) - (a.latest?.time ?? 0) || b.count - a.count)
}

/** The things nothing was recorded for yet, which `trends` leaves out. */
export const untracked = (definitions) => definitions.filter((d) => !(d.reading_count > 0))

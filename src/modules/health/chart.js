import { dayOf, when } from './rules.js'

// How readings that carry no chart settings were kept by older versions.
const LEGACY = { average: 'mean', sum: 'sum', total: 'latest' }

/** What `point` says about how it may be drawn: `{ kind, aggregation, display, … }`. */
function settings (point) {
  if (point.chart?.kind) return point.chart
  const aggregation = LEGACY[point.visualization] ?? 'none'
  return { kind: 'unknown', aggregation, display: ['sum', 'latest'].includes(aggregation) ? 'bars' : 'dots', legacy: true }
}

const day = (stamp) => dayOf(when(stamp))
const happened = (p) => p.chart?.observed_at ?? p.chart?.period_start ?? p.timestamp
const spansDays = (p) => Boolean(p.chart?.period_start) && day(p.chart.period_start) !== day(p.chart.period_end)

/** Whether any two of the periods the points are for overlap, so adding them would count time twice. */
function overlap (points) {
  let end = -Infinity
  for (const { chart } of points.filter((p) => p.chart?.period_start).sort((a, b) => when(a.chart.period_start) - when(b.chart.period_start))) {
    if (when(chart.period_start) < end) return true
    end = Math.max(end, when(chart.period_end))
  }
  return false
}

const COMBINE = {
  sum: (values) => values.reduce((a, b) => a + b, 0),
  mean: (values) => COMBINE.sum(values) / values.length,
  median: (values) => {
    const sorted = [...values].sort((a, b) => a - b)
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
  },
  max: (values) => Math.max(...values),
  count: (values) => values.length,
  latest: (values) => values.at(-1)
}

const asIs = (points) => points.map((p) => ({
  time: when(happened(p)),
  value: p.value,
  ...(p.chart?.period_start ? { from: when(p.chart.period_start), to: when(p.chart.period_end) } : {})
}))

/** One group's points, combined by day only where every one of them says that is sound. */
function combined (points, { aggregation, legacy }, truncated) {
  const sound = aggregation !== 'none' &&
    (legacy || points.every((p) => p.chart.observed_at || p.chart.period_start)) &&
    (aggregation === 'latest' || !points.some(spansDays)) &&
    !(aggregation === 'sum' && overlap(points))
  if (!sound) return asIs(points)
  const groups = new Map()
  for (const p of points) {
    const at = aggregation === 'latest' && p.chart?.period_start ? `${p.chart.period_start}/${p.chart.period_end}` : day(happened(p))
    groups.set(at, [...(groups.get(at) ?? []), p])
  }
  // The oldest day of a list that was cut short may be missing readings.
  const parts = [...groups.values()].slice(truncated ? 1 : 0)
  if (!parts.length) return asIs(points)
  return parts.map((part) => {
    const ordered = [...part].sort((a, b) => when(a.chart?.observed_at ?? a.timestamp) - when(b.chart?.observed_at ?? b.timestamp))
    return { ...asIs(ordered).at(-1), value: COMBINE[aggregation](ordered.map((p) => p.value)) }
  })
}

/**
 * A trackable's readings (oldest first, as `trackable_history` gives them) as
 * what can be drawn: `[{ display, aggregation, scale, points: [{ time, value }] }]`,
 * the one with the newest reading first. Readings of different kinds are
 * never drawn together, and are combined by day only where Self-Health's
 * settings for each allow it. A day without readings has no point.
 * `display` is dots, trend, bars, steps, or intervals (points then have `from` and `to`).
 */
export function chartSeries (points, truncated = false) {
  const groups = new Map()
  for (const point of points) {
    const s = settings(point)
    const key = JSON.stringify([s.kind, s.aggregation, s.display, s.scale_min, s.scale_max])
    groups.set(key, [...(groups.get(key) ?? []), point])
  }
  return [...groups.values()].map((group) => {
    const s = settings(group[0])
    return {
      display: s.display,
      aggregation: s.aggregation,
      scale: s.scale_max === undefined ? null : [s.scale_min, s.scale_max],
      points: combined(group, s, truncated).sort((a, b) => a.time - b.time)
    }
  }).sort((a, b) => b.points.at(-1).time - a.points.at(-1).time)
}

/** Round numbers across `[low, high]`, about `count` of them, both ends covered. */
export function ticks (low, high, count = 3) {
  const span = high - low || Math.abs(high) || 1
  const rough = span / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)
  const first = Math.floor(low / step + 1e-9)
  const last = Math.max(Math.ceil(high / step - 1e-9), first + 1)
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)))
}

/**
 * Where a series goes in a plot of `width` by `height`, within `range`
 * (`[from, to]`, instants): `{ marks: [{ x, y, … }], line, base, ticks: [{ y, value }] }`.
 * Bars and steps start at zero, as their length is the amount. `line` is the
 * path through a trend or steps, else null.
 */
export function layout ({ display, scale, points }, range, { width, height, inset = 6 }) {
  const values = points.map((p) => p.value)
  const zero = display === 'bars' || display === 'steps'
  const marksAt = scale ?? ticks(Math.min(...values, ...(zero ? [0] : [])), Math.max(...values, ...(zero ? [0] : [])))
  // A reading outside its own scale still shows.
  const low = Math.min(marksAt[0], ...values)
  const high = Math.max(marksAt.at(-1), ...values)
  const [from, to] = range
  const x = (time) => (to === from ? width / 2 : inset + ((time - from) / (to - from)) * (width - inset * 2))
  const y = (value) => inset + ((high - value) / (high - low || 1)) * (height - inset * 2)
  const marks = points.map((p) => ({ ...p, x: x(p.time), y: y(p.value), ...(p.from === undefined ? {} : { x1: x(Math.max(p.from, from)), x2: x(Math.min(p.to, to)) }) }))
  const at = (p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`
  let line = null
  if (marks.length > 1 && display === 'trend') line = `M${marks.map(at).join('L')}`
  if (marks.length > 1 && display === 'steps') line = `M${at(marks[0])}${marks.slice(1).map((p) => `H${p.x.toFixed(1)}V${p.y.toFixed(1)}`).join('')}`
  return { marks, line, base: y(Math.max(low, Math.min(0, high))), ticks: marksAt.map((value) => ({ value, y: y(value) })) }
}

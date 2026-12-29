import { describe, expect, it } from 'vitest'
import { compare, dayOf, duePredictions, matchingReading, nextStep, numeric, openQuestions, trends, when } from 'src/modules/health/rules.js'

const DAY = 24 * 3600 * 1000
const NOW = new Date(2026, 11, 22, 12).getTime()
const ago = (days) => NOW - days * DAY
const local = (time) => {
  const d = new Date(time)
  return `${dayOf(time)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00.123456`
}
const point = (days, value, chart) => ({ timestamp: local(ago(days)), value, chart })

describe('when', () => {
  it('reads local, zoned, and spaced stamps as the same instant, and a date as that day here', () => {
    const time = new Date(2026, 11, 22, 9, 30).getTime()
    expect(when('2026-12-22T09:30:00.000999')).toBe(time)
    expect(when('2026-12-22 09:30:00')).toBe(time)
    expect(when(new Date(time).toISOString())).toBe(time)
    expect(when('2026-12-22')).toBe(new Date(2026, 11, 22).getTime())
    for (const bad of [null, undefined, '', 'soon', 5]) expect(when(bad)).toBeNaN()
  })
})

describe('numeric', () => {
  it('takes numbers and numeric text only', () => {
    expect(['62', 62, ' 1.5 '].map(numeric)).toEqual([62, 62, 1.5])
    expect(['', ' ', 'high', null, undefined, NaN, Infinity, true, [5]].map(numeric)).toEqual(Array(9).fill(null))
  })
})

describe('openQuestions', () => {
  const report = { metadata: { timestamp: local(ago(2)) }, report: { questions: [{ tag: 'heartRate', reasoning: 'Why' }, { tag: 'sleep' }, { tag: 'sleep' }, { tag: '' }] } }
  it('asks each once, until it is measured after the report', () => {
    const entries = [{ type: 'statement', tag: 'heartRate', value: '62', timestamp: local(ago(3)) }]
    expect(openQuestions(report, entries)).toEqual([{ tag: 'heartRate', reasoning: 'Why' }, { tag: 'sleep', reasoning: '' }])
    // The same time with a zone still counts as after.
    entries.push({ type: 'reflection', tag: 'heartRate', value: '60', timestamp: new Date(ago(1)).toISOString() })
    expect(openQuestions(report, entries).map((q) => q.tag)).toEqual(['sleep'])
  })
  it('is not answered by text, nor by a question of the Doctor', () => {
    const since = { tag: 'sleep', timestamp: local(ago(1)) }
    expect(openQuestions(report, [{ ...since, type: 'statement', value: 'well' }, { ...since, type: 'question', value: null }])).toHaveLength(2)
  })
  it('asks nothing before the first report', () => {
    expect(openQuestions({ report: null, metadata: null }, [])).toEqual([])
    expect(openQuestions(null, [])).toEqual([])
  })
})

const prediction = (id, dueDays, extra) => ({
  id, type: 'prediction', tag: '["fiber","weight"]', value: '[30,-2]', timestamp: local(ago(dueDays + 14)), evaluate_at: dayOf(ago(dueDays)), reasoning: 'Why', ...extra
})

const WEIGHED = [{ type: 'statement', tag: 'weight', value: '176', timestamp: local(ago(60)) }]

describe('duePredictions', () => {
  it('lists those whose day has come, newest first, at most three, without the answered', () => {
    const entries = [prediction(1, 9), prediction(2, 0), prediction(3, -1), prediction(4, 3), prediction(5, 5), prediction(6, 7)]
    expect(duePredictions(entries, [4], NOW, WEIGHED, []).map((p) => p.id)).toEqual([2, 5, 6])
    expect(duePredictions(entries, [], NOW, WEIGHED, [])[0]).toMatchObject({ action: 'fiber', outcome: 'weight', amount: 30, change: -2 })
  })
  it('skips what cannot be read as one', () => {
    const bad = [{ tag: 'fiber' }, { tag: '["fiber"]' }, { value: null }, { value: '[30,"less"]' }, { evaluate_at: null }, { timestamp: '' }, { type: 'question' }]
    expect(duePredictions(bad.map((extra, id) => prediction(id, 1, extra)), [], NOW, WEIGHED, [])).toEqual([])
  })
  it('skips one for the day it was made', () => {
    expect(duePredictions([prediction(1, 2, { timestamp: local(ago(2)) })], [], NOW, WEIGHED, [])).toEqual([])
  })
  it('skips one with nothing from before it to compare, unless older readings may be missing', () => {
    const since = [{ ...WEIGHED[0], timestamp: local(ago(3)) }]
    const text = [{ ...WEIGHED[0], value: 'heavy' }]
    const due = (readings, count) => duePredictions([prediction(1, 1)], [], NOW, readings, [{ tag: 'weight', reading_count: count }])
    expect(due([], 0)).toEqual([])
    expect(due(text, 0)).toEqual([])
    expect(due(since, 1)).toEqual([])
    expect(due(since, 300)).toHaveLength(1)
  })
})

describe('compare', () => {
  const [p] = duePredictions([prediction(1, 0)], [], NOW, WEIGHED, [])
  it("compares the outcome's last readings at each end, and what was logged of the action", () => {
    const sum = { aggregation: 'sum' }
    expect(compare(p, [point(20, 180), point(15, 176), point(6, 175), point(1, 174.6)],
      [point(16, 99), point(5, 20, sum), point(5, 10, sum), point(3, 18)])).toEqual({
      before: 176, after: 174.6, change: 174.6 - 176, at: when(local(ago(1))), days: 2, average: 24
    })
  })
  it('says what is missing, and does not take the reading before it as the one after', () => {
    expect(compare(p, [], [])).toEqual({ before: null, after: null, change: null, at: null, days: 0, average: null })
    expect(compare(p, [point(15, 176)], [])).toMatchObject({ before: 176, after: null, change: null })
    expect(compare(p, [point(5, 175)], [])).toMatchObject({ before: null, after: 175, change: null })
  })
  it('takes the first reading after its day where there was none by then', () => {
    const [early] = duePredictions([prediction(1, 5)], [], NOW, WEIGHED, [])
    expect(compare(early, [point(25, 176), point(3, 175), point(1, 170)], [])).toMatchObject({ after: 175, at: when(local(ago(3))) })
  })
  it('gives no average where a day has readings that do not combine', () => {
    expect(compare(p, [], [point(5, 20, { aggregation: 'none' }), point(5, 10, { aggregation: 'none' }), point(3, 18)])).toMatchObject({ days: 2, average: null })
    expect(compare(p, [], [point(5, 20, { aggregation: 'sum' }), point(5, 10, { aggregation: 'latest' })])).toMatchObject({ days: 1, average: null })
  })
  it.each([['mean', 15], ['latest', 10], ['max', 20]])('combines a day by %s', (aggregation, average) => {
    expect(compare(p, [], [point(5, 20, { aggregation }), point(5, 10, { aggregation })]).average).toBe(average)
  })
})

describe('matchingReading', () => {
  const reading = (id, value, extra = {}) => ({ id, kind: 'trackable', status: 'pending', created_at: new Date(NOW).toISOString(), payload: { tag: 'heartRate', value }, ...extra })
  it('is the one new reading, of that kind and value', () => {
    const waiting = [reading('old', '70')]
    expect(matchingReading(waiting, [...waiting, reading('a', '62')], 'heartRate', '62.0', NOW)?.id).toBe('a')
    // Beside a thought, which stays to be approved.
    expect(matchingReading([], [reading('a', '62'), { id: 't', kind: 'thought', payload: {} }], 'heartRate', 62, NOW)?.id).toBe('a')
  })
  it.each([
    ['another value', [reading('a', '26')]],
    ['another thing', [reading('a', '62', { payload: { tag: 'weight', value: '62' } })]],
    ['two readings', [reading('a', '62'), reading('b', '62')]],
    ['a thought alone', [{ id: 't', kind: 'thought', status: 'pending', payload: { thought: '62' } }]],
    ['nothing', []]
  ])('is none for %s', (_name, after) => {
    expect(matchingReading([], after, 'heartRate', 62, NOW)).toBeNull()
  })
  it('is one waiting since today when nothing is new, but not an older one', () => {
    const today = [reading('a', '62')]
    expect(matchingReading(today, today, 'heartRate', 62, NOW)?.id).toBe('a')
    const older = [reading('a', '62', { created_at: new Date(ago(1)).toISOString() })]
    expect(matchingReading(older, older, 'heartRate', 62, NOW)).toBeNull()
  })
})

describe('nextStep', () => {
  const days = (...list) => list.map(ago)
  const facts = (changes) => ({ draft: false, run: null, reports: [], records: [], story: false, storyAt: null, storyTried: null, ...changes })
  const next = (changes) => nextStep(facts(changes), NOW)

  it('suggests nothing at first, then a report after three days with records', () => {
    expect(next({})).toBeNull()
    expect(next({ records: days(0, 0, 1) })).toBeNull()
    expect(next({ records: days(0, 1, 5) })).toEqual({ kind: 'doctor', days: 3 })
  })
  it('puts a draft first, then a run', () => {
    expect(next({ draft: true, run: 'doctor', records: days(0, 1, 2) })).toEqual({ kind: 'draft' })
    expect(next({ run: 'doctor', records: days(0, 1, 2) })).toEqual({ kind: 'run', agent: 'doctor' })
  })
  it('suggests the story after a report and seven days, unless tried within 14 days', () => {
    const week = { reports: days(0), records: days(0, 1, 2, 3, 4, 5, 6) }
    expect(next(week)).toEqual({ kind: 'story', days: 7 })
    expect(next({ ...week, records: days(0, 1, 2, 3, 4, 5) })).toBeNull()
    expect(next({ ...week, storyTried: ago(13) })).toBeNull()
    expect(next({ ...week, storyTried: ago(14) })).toEqual({ kind: 'story', days: 7 })
  })
  it('suggests asking again after two days with records since the last report', () => {
    expect(next({ reports: days(9, 3), records: days(0, 1, 5), story: true })).toEqual({ kind: 'doctor-again', days: 2 })
    expect(next({ reports: days(3), records: days(1, 5), story: true })).toBeNull()
  })
  it('suggests a fresh story after 30 days and two reports', () => {
    const old = { story: true, storyAt: ago(30), reports: days(1, 10) }
    expect(next(old)).toEqual({ kind: 'story-again' })
    expect(next({ ...old, storyAt: ago(29) })).toBeNull()
    expect(next({ ...old, reports: days(1, 31) })).toBeNull()
    expect(next({ ...old, storyTried: ago(2) })).toBeNull()
  })
})

describe('trends', () => {
  it('lists what has readings, most recently measured first, with the latest', () => {
    const definitions = [{ tag: 'mood', reading_count: 3 }, { tag: 'fiber', reading_count: 0 }, { tag: 'old', reading_count: 1 }, { tag: 'weight', reading_count: 2 }]
    const entries = [
      { type: 'statement', tag: 'mood', value: '7', timestamp: local(ago(2)) },
      { type: 'statement', tag: 'weight', value: '175', timestamp: local(ago(1)) },
      { type: 'statement', tag: 'weight', value: '176', timestamp: local(ago(4)) },
      { type: 'statement', tag: 'mood', value: 'fine', timestamp: local(ago(0)) }
    ]
    expect(trends(definitions, entries).map((t) => [t.tag, t.count, t.latest?.value ?? null])).toEqual([['weight', 2, 175], ['mood', 3, 7], ['old', 1, null]])
  })
})

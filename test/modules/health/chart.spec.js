import { describe, expect, it } from 'vitest'
import { chartSeries, layout, ticks } from 'src/modules/health/chart.js'

const at = (day, hour = 9) => new Date(2026, 11, day, hour).toISOString()
const point = (day, value, chart, extra = {}) => ({ id: `${day}-${value}`, timestamp: at(day, extra.hour), value, chart: { kind: 'measurement', aggregation: 'none', display: 'trend', ...chart } })
const values = (series) => series.points.map((p) => p.value)

describe('chartSeries', () => {
  it('keeps every reading where they are not to be combined', () => {
    const [one] = chartSeries([point(1, 60), point(1, 70, {}, { hour: 20 }), point(3, 65)])
    expect(values(one)).toEqual([60, 70, 65])
    expect(one.display).toBe('trend')
  })

  it('adds a day’s amounts only when their times are known', () => {
    const amount = { kind: 'amount', aggregation: 'sum', display: 'bars' }
    expect(values(chartSeries([point(1, 10, amount), point(1, 5, amount, { hour: 12 })])[0])).toEqual([10, 5])
    const known = (day, value, hour) => point(day, value, { ...amount, observed_at: at(day, hour) }, { hour })
    expect(values(chartSeries([known(1, 10, 8), known(1, 5, 12), known(3, 7, 8)])[0])).toEqual([15, 7])
  })

  it('does not add periods that overlap', () => {
    const period = (from, to, value) => point(1, value, { kind: 'amount', aggregation: 'sum', display: 'bars', period_start: at(1, from), period_end: at(1, to) })
    expect(values(chartSeries([period(8, 12, 10), period(11, 13, 5)])[0])).toEqual([10, 5])
    expect(values(chartSeries([period(8, 11, 10), period(11, 13, 5)])[0])).toEqual([15])
  })

  it('takes the latest total of a period, and leaves out a day that was cut short', () => {
    const total = (day, value, hour) => point(day, value, { kind: 'daily_total', aggregation: 'latest', display: 'bars', observed_at: at(day, hour) }, { hour })
    const points = [total(1, 10, 8), total(1, 24, 20), total(2, 30, 20)]
    expect(values(chartSeries(points)[0])).toEqual([24, 30])
    expect(values(chartSeries(points, true)[0])).toEqual([30])
  })

  it('never mixes kinds, and puts the newest first', () => {
    const series = chartSeries([point(1, 60), point(2, 3, { kind: 'rating', display: 'dots' }), point(1, 61, {}, { hour: 10 })])
    expect(series.map(values)).toEqual([[3], [60, 61]])
  })
})

describe('layout', () => {
  const box = { width: 100, height: 50, inset: 0 }
  const points = [{ time: 0, value: 170 }, { time: 10, value: 180 }]

  it('draws a line through a trend, and none through dots', () => {
    expect(layout({ display: 'trend', points }, [0, 10], box).line).toMatch(/^M0\.0,.*L100\.0,/)
    expect(layout({ display: 'dots', points }, [0, 10], box).line).toBeNull()
  })

  it('starts bars at zero, and a trend near its readings', () => {
    expect(layout({ display: 'bars', points }, [0, 10], box).ticks[0].value).toBe(0)
    expect(layout({ display: 'bars', points }, [0, 10], box).base).toBe(50)
    expect(layout({ display: 'trend', points }, [0, 10], box).ticks[0].value).toBe(170)
  })

  it('keeps one lone or unchanging value inside the plot', () => {
    for (const same of [[{ time: 5, value: 0 }], [{ time: 0, value: 7 }, { time: 10, value: 7 }]]) {
      const { marks } = layout({ display: 'trend', points: same }, [same[0].time, same.at(-1).time], box)
      for (const { x, y } of marks) expect([x >= 0 && x <= 100, y >= 0 && y <= 50]).toEqual([true, true])
    }
  })
})

it('ticks are round, and cover the range', () => {
  expect(ticks(0, 24)).toEqual([0, 10, 20, 30])
  expect(ticks(174.2, 176.1)).toEqual([174, 175, 176, 177])
  expect(ticks(-3, 4).at(0)).toBeLessThanOrEqual(-3)
})

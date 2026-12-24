import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { NOW_REFRESH_MS, useNow } from 'src/composables/now.js'

const START = Date.parse('2026-12-05T12:00:00Z')
const scopes = []
function use () {
  const scope = effectScope()
  scopes.push(scope)
  return { now: scope.run(useNow), stop: () => scope.stop() }
}
const show = (hidden) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => vi.useFakeTimers({ now: START }))
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('useNow', () => {
  it('moves on its own, with one timer for every user, until the last one goes', () => {
    const a = use()
    const b = use()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(NOW_REFRESH_MS)
    expect(a.now.value).toBe(START + NOW_REFRESH_MS)
    a.stop()
    vi.advanceTimersByTime(NOW_REFRESH_MS)
    expect(b.now.value).toBe(START + 2 * NOW_REFRESH_MS)
    b.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is right at once when used again after a break', () => {
    use().stop()
    vi.setSystemTime(START + 3_600_000)
    expect(use().now.value).toBe(START + 3_600_000)
  })

  it('catches up when the page is shown again, not when it is hidden', () => {
    const { now } = use()
    vi.setSystemTime(START + 5_000)
    show(true)
    expect(now.value).toBe(START)
    show(false)
    expect(now.value).toBe(START + 5_000)
  })
})

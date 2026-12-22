import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useThreadStore } from 'src/stores/thread.js'
import { RESTORE_WAIT_MS, cameBack, forgetThreadPlaces, saveThreadPlace, threadReturn } from 'src/composables/thread-scroll.js'
import { feedScrollBehavior } from 'src/composables/feed-scroll.js'

const at = (id) => ({ path: `/t/${id}`, fullPath: `/t/${id}`, params: { id: String(id) }, query: {} })

// Thread nodes laid out from `top` (page coordinates), 100px each, under a 50px bar.
function layout (ids, top) {
  document.body.innerHTML = `<div data-test="thread-bar" style="top: 0px"></div>` +
    ids.map((id) => `<div data-node-id="${id}"></div>`).join('')
  Object.defineProperty(document.querySelector('[data-test="thread-bar"]'), 'offsetHeight', { value: 50, configurable: true })
  document.querySelectorAll('[data-node-id]').forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: top + i * 100 - window.scrollY, bottom: top + (i + 1) * 100 - window.scrollY })
  })
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  forgetThreadPlaces()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('thread places', () => {
  it('on Back, waits for the thread and returns to the thought that was at the top', async () => {
    vi.stubGlobal('scrollY', 330)
    layout(['1', '2', '3', '4'], 100)
    saveThreadPlace(at(1))
    // Node 3 starts at 300 - 330 = -30, under the bar at 50: node 4 (at 70, 20 below) is kept.
    const thread = useThreadStore()
    thread.loading = true
    vi.stubGlobal('scrollY', 0)
    const returning = threadReturn(at(1), { left: 0, top: 330 })
    layout(['1', '2', '3', '4'], 160)
    thread.askedId = '1'
    thread.focusId = 1
    thread.loading = false
    // Node 4 now starts at 460: 460 - 50 - 20.
    expect(await returning).toEqual({ left: 0, top: 390 })
  })

  it('tells the page a thread was come back to, once, so it keeps that place', async () => {
    vi.stubGlobal('scrollY', 0)
    expect(cameBack(at(1))).toBe(false)
    await threadReturn(at(1), { left: 0, top: 0 })
    expect(cameBack(at(2))).toBe(false)
    await threadReturn(at(1), { left: 0, top: 0 })
    expect(cameBack(at(1))).toBe(true)
    expect(cameBack(at(1))).toBe(false)
  })

  it('goes where the browser kept it when the thread never shows or lost its thoughts', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('scrollY', 330)
    layout(['1', '2', '3', '4'], 100)
    saveThreadPlace(at(1))
    useThreadStore().loading = true
    const waiting = threadReturn(at(1), { left: 0, top: 330 })
    await vi.advanceTimersByTimeAsync(RESTORE_WAIT_MS)
    document.body.innerHTML = ''
    expect(await waiting).toEqual({ left: 0, top: 330 })
  })

  it('goes where the browser kept it when none of the kept thoughts is shown any more', async () => {
    vi.stubGlobal('scrollY', 330)
    layout(['1', '2', '3', '4'], 100)
    saveThreadPlace(at(1))
    const thread = useThreadStore()
    thread.askedId = '1'
    thread.focusId = 1
    layout(['1', '2'], 100)
    expect(await threadReturn(at(1), { left: 0, top: 777 })).toEqual({ left: 0, top: 777 })
  })

  it('settles at once on a thread that failed to load', async () => {
    vi.stubGlobal('scrollY', 330)
    layout(['1', '2', '3', '4'], 100)
    saveThreadPlace(at(1))
    useThreadStore().error = 'Not found'
    expect(await threadReturn(at(1), { left: 0, top: 5 })).toEqual({ left: 0, top: 330 })
  })

  it('keeps no place at the very top, or after the session resets', async () => {
    vi.stubGlobal('scrollY', 0)
    layout(['1', '2'], 100)
    saveThreadPlace(at(1))
    expect(await threadReturn(at(1), { left: 0, top: 0 })).toEqual({ left: 0, top: 0 })
    vi.stubGlobal('scrollY', 330)
    saveThreadPlace(at(2))
    forgetThreadPlaces()
    expect(await threadReturn(at(2), null)).toEqual({ left: 0, top: 0 })
  })

  it('is what the router uses for Back to a thread, and only then', async () => {
    const behavior = feedScrollBehavior(['/'])
    expect(behavior(at(5), at(6))).toEqual({ left: 0, top: 0 })
    await expect(behavior(at(5), at(6), { left: 0, top: 80 })).resolves.toEqual({ left: 0, top: 80 })
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { arrivalsBetween, useArrivals } from 'src/composables/arrivals.js'

const state = (ids, { key = 'feed', busy = false } = {}) => ({ key, ids, busy })

describe('arrivalsBetween', () => {
  it('is the ids that are new while the list stayed idle and the same list', () => {
    expect([...arrivalsBetween(state([1, 2]), state([3, 1, 2]))]).toEqual(['3'])
    expect([...arrivalsBetween(state([1, 2]), state([4, 3, 2, 1]))]).toEqual(['4', '3'])
  })

  it('is nothing for a first showing, a load, another list, or a list that was empty', () => {
    expect(arrivalsBetween(undefined, state([1])).size).toBe(0)
    expect(arrivalsBetween(state([1], { busy: true }), state([2, 1])).size).toBe(0)
    expect(arrivalsBetween(state([1]), state([2, 1], { busy: true })).size).toBe(0)
    expect(arrivalsBetween(state([1], { key: 'a' }), state([2, 1], { key: 'b' })).size).toBe(0)
    expect(arrivalsBetween(state([]), state([1, 2])).size).toBe(0)
  })

  it('compares ids as strings', () => {
    expect([...arrivalsBetween(state([1]), state(['1', 2]))]).toEqual(['2'])
  })
})

describe('useArrivals', () => {
  const real = HTMLElement.prototype.animate
  afterEach(() => { HTMLElement.prototype.animate = real })

  it('grows in only an element, or one holding an element, whose id arrived', async () => {
    const animate = vi.fn(() => ({}))
    HTMLElement.prototype.animate = animate
    const list = reactive(state([1, 2]))
    const { enter } = useArrivals(() => ({ ...list, ids: [...list.ids] }), 'data-id')
    list.ids = [3, 1, 2]
    await nextTick()
    const el = (id) => Object.assign(document.createElement('div'), { innerHTML: id ? `<p data-id="${id}"></p>` : '' })

    const arrived = el(3)
    const settled = vi.fn()
    enter(arrived, settled)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate.mock.instances[0]).toBe(arrived)
    expect(settled).not.toHaveBeenCalled()

    const old = document.createElement('div')
    old.setAttribute('data-id', '1')
    const now = vi.fn()
    enter(old, now)
    enter(el(null), now)
    expect(now).toHaveBeenCalledTimes(2)
    expect(animate).toHaveBeenCalledTimes(1)
  })

  it('with throughLoads, grows in what a load of the list shown adds', async () => {
    HTMLElement.prototype.animate = vi.fn(() => ({}))
    const list = reactive(state([1, 2]))
    const { enter } = useArrivals(() => ({ ...list, ids: [...list.ids] }), 'data-id', { throughLoads: true })
    const el = (id) => { const d = document.createElement('div'); d.setAttribute('data-id', String(id)); return d }
    list.busy = true
    await nextTick()
    list.ids = [1, 2, 3]
    await nextTick()
    const during = vi.fn()
    enter(el(3), during)
    expect(during).toHaveBeenCalled()
    list.busy = false
    await nextTick()
    const after = vi.fn()
    enter(el(3), after)
    expect(after).not.toHaveBeenCalled()
    expect(HTMLElement.prototype.animate).toHaveBeenCalledTimes(1)
  })

  it('with throughLoads, counts nothing as arrived by the load it was set up during', async () => {
    HTMLElement.prototype.animate = vi.fn(() => ({}))
    const list = reactive(state([1], { busy: true }))
    const { enter } = useArrivals(() => ({ ...list, ids: [...list.ids] }), 'data-id', { throughLoads: true })
    Object.assign(list, { ids: [1, 2], busy: false })
    await nextTick()
    const d = document.createElement('div')
    d.setAttribute('data-id', '2')
    const shown = vi.fn()
    enter(d, shown)
    expect(shown).toHaveBeenCalled()
  })

  it('with throughLoads, still shows another list at once', async () => {
    HTMLElement.prototype.animate = vi.fn(() => ({}))
    const list = reactive(state([1, 2]))
    const { enter } = useArrivals(() => ({ ...list, ids: [...list.ids] }), 'data-id', { throughLoads: true })
    list.busy = true
    await nextTick()
    Object.assign(list, { key: 'other', ids: [3], busy: false })
    await nextTick()
    const shown = vi.fn()
    const d = document.createElement('div')
    d.setAttribute('data-id', '3')
    enter(d, shown)
    expect(shown).toHaveBeenCalled()
  })
})

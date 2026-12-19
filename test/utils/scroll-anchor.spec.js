import { afterEach, describe, expect, it, vi } from 'vitest'
import { anchorOf, barBottom, scrollFor } from 'src/utils/scroll-anchor.js'

const item = (id, top, height) => ({ id, getBoundingClientRect: () => ({ top, bottom: top + height }) })
const idOf = (el) => el.id

describe('anchorOf', () => {
  it('keeps the first thought that starts in view, not a taller one cut off above it', () => {
    // "a" holds an open form and starts above the bar at 100; "b" starts 40 below it.
    const items = [item('a', 20, 500), item('b', 140, 100), item('c', 240, 100)]
    expect(anchorOf(items, 100, idOf, 1)).toEqual({ ids: ['b', 'c'], offset: 40 })
  })

  it('falls back on the thought under the top edge when none starts in view', () => {
    expect(anchorOf([item('a', -400, 2000)], 100, idOf)).toEqual({ ids: ['a'], offset: -500 })
    expect(anchorOf([item('a', -400, 100)], 100, idOf)).toBeNull()
  })
})

describe('scrollFor', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('puts the first kept thought that is shown back at its distance under the top', () => {
    vi.stubGlobal('scrollY', 1000)
    const items = [item('c', 600, 100)]
    expect(scrollFor({ ids: ['b', 'c'], offset: 40 }, items, 100, idOf)).toBe(1000 + 600 - 100 - 40)
    expect(scrollFor({ ids: ['x'], offset: 0 }, items, 100, idOf)).toBeNull()
  })
})

describe('barBottom', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('puts the top of the view at the top of the page when there is no bar', () => {
    expect(barBottom(null)).toBe(0)
  })

  it('adds the bar\'s height to where it sticks', () => {
    document.body.innerHTML = '<div style="position: sticky; top: 56px"></div><div></div>'
    const [stuck, plain] = document.body.children
    Object.defineProperty(stuck, 'offsetHeight', { value: 40 })
    Object.defineProperty(plain, 'offsetHeight', { value: 30 })
    expect(barBottom(stuck)).toBe(96)
    expect(barBottom(plain)).toBe(30)
  })
})

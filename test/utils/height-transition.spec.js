import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SETTLE_MS, foldAway, growIn, reshapeFrom, resizeFrom } from 'src/utils/height-transition.js'

const STYLE = {
  paddingTop: '4px',
  paddingBottom: '6px',
  borderTopWidth: '1px',
  borderBottomWidth: '2px',
  marginTop: '3px',
  marginBottom: '5px'
}

const styles = new Map()

const animation = () => ({ cancel: vi.fn(), onfinish: null, oncancel: null })

// An element as the transitions measure it, with Web Animations that only record what they were asked.
function element ({ parent = null, children = [], size = {} } = {}) {
  const el = {
    style: {},
    scrollHeight: 120,
    offsetHeight: 80,
    offsetWidth: 200,
    parentElement: parent,
    children,
    animations: [],
    animate: vi.fn((frames, options) => {
      const run = animation()
      el.animations.push({ frames, options, run })
      return run
    }),
    ...size
  }
  styles.set(el, STYLE)
  return el
}

const child = () => ({ animate: vi.fn() })
const reduceMotion = (matches) => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches })))

beforeEach(() => {
  vi.stubGlobal('getComputedStyle', (el) => styles.get(el) ?? {})
  reduceMotion(false)
})
afterEach(() => {
  styles.clear()
  vi.unstubAllGlobals()
})

describe('growIn and foldAway', () => {
  it('opens an element from nothing to its height, padding and border, taking up the gap before it', () => {
    const parent = {}
    styles.set(parent, { rowGap: '8px' })
    const el = element({ parent })
    const done = vi.fn()
    growIn(el, done)
    const [{ frames, options, run }] = el.animations
    expect(frames).toEqual([
      { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', marginTop: '-8px', marginBottom: '0px', opacity: 0 },
      { height: '123px', ...STYLE, opacity: 1 }
    ])
    expect(options).toMatchObject({ duration: 220, fill: 'forwards' })
    expect(el.style.overflow).toBe('hidden')
    expect(done).not.toHaveBeenCalled()
    run.onfinish()
    expect(el.style.overflow).toBe('')
    expect(done).toHaveBeenCalledTimes(1)
    // It lets go of the held last frame, and the cancel that causes ends nothing twice.
    expect(run.cancel).toHaveBeenCalledTimes(1)
    run.oncancel()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('folds an element away from the height it has, keeping the last frame until it is removed', () => {
    const parent = {}
    styles.set(parent, { rowGap: 'normal' })
    const el = element({ parent })
    const done = vi.fn()
    foldAway(el, done)
    const [{ frames, run }] = el.animations
    expect(frames[0]).toEqual({ height: '80px', ...STYLE, opacity: 1 })
    expect(frames[1]).toMatchObject({ height: '0px', marginTop: '0px', opacity: 0 })
    run.oncancel()
    expect(done).toHaveBeenCalledTimes(1)
    expect(run.cancel).not.toHaveBeenCalled()
  })

  it('leaves no gap to take up for an element outside the page', () => {
    const el = element()
    foldAway(el, () => {})
    expect(el.animations[0].frames[1].marginTop).toBe('0px')
  })

  it('simply shows or removes the element without Web Animations or with reduced motion', () => {
    const done = vi.fn()
    growIn({ style: {} }, done)
    expect(done).toHaveBeenCalledTimes(1)
    reduceMotion(true)
    const el = element()
    foldAway(el, done)
    expect(done).toHaveBeenCalledTimes(2)
    expect(el.animate).not.toHaveBeenCalled()
  })

  it('animates when the browser cannot say whether motion is reduced', () => {
    vi.stubGlobal('matchMedia', undefined)
    const el = element()
    growIn(el, () => {})
    expect(el.animate).toHaveBeenCalledTimes(1)
  })

  it('settles a little after the transition takes', () => {
    expect(SETTLE_MS).toBe(240)
  })
})

describe('resizeFrom', () => {
  it('eases from the old height to the new one, fading the content in', () => {
    const shown = child()
    const el = element({ children: [shown, {}] })
    resizeFrom(el, 40)
    const [{ frames, run }] = el.animations
    expect(frames).toEqual([{ height: '40px' }, { height: '80px' }])
    expect(shown.animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.objectContaining({ duration: 220 }))
    expect(el.style.overflow).toBe('hidden')
    run.onfinish()
    expect(el.style.overflow).toBe('')
  })

  it('keeps the content as it is without fading', () => {
    const shown = child()
    const el = element({ children: [shown] })
    resizeFrom(el, 200, { fade: false })
    expect(el.animate).toHaveBeenCalledTimes(1)
    expect(shown.animate).not.toHaveBeenCalled()
    el.animations[0].run.oncancel()
    expect(el.style.overflow).toBe('')
  })

  it('does nothing when the height barely changed, without Web Animations, or with reduced motion', () => {
    const el = element()
    resizeFrom(el, 80.5)
    resizeFrom({ offsetHeight: 80, style: {} }, 10)
    reduceMotion(true)
    resizeFrom(el, 10)
    expect(el.animate).not.toHaveBeenCalled()
    expect(el.style.overflow).toBeUndefined()
  })
})

describe('reshapeFrom', () => {
  it('eases from the old size to the new one, fading the content in', () => {
    const shown = child()
    const el = element({ children: [shown, {}] })
    reshapeFrom(el, { width: 100, height: 80 })
    const [{ frames, run }] = el.animations
    expect(frames).toEqual([{ width: '100px', height: '80px' }, { width: '200px', height: '80px' }])
    expect(shown.animate).toHaveBeenCalledTimes(1)
    expect(el.style.overflow).toBe('hidden')
    run.oncancel()
    expect(el.style.overflow).toBe('')
  })

  it('eases a change of height alone', () => {
    const el = element()
    reshapeFrom(el, { width: 200, height: 30 })
    expect(el.animations[0].frames[0]).toEqual({ width: '200px', height: '30px' })
    el.animations[0].run.onfinish()
    expect(el.style.overflow).toBe('')
  })

  it('does nothing without an element, a size before, Web Animations, a change, or with reduced motion', () => {
    const el = element()
    reshapeFrom(null, { width: 1, height: 1 })
    reshapeFrom(el, null)
    reshapeFrom({ style: {}, offsetWidth: 1, offsetHeight: 1, children: [] }, { width: 9, height: 9 })
    reshapeFrom(el, { width: 200.4, height: 79.6 })
    reduceMotion(true)
    reshapeFrom(el, { width: 10, height: 10 })
    expect(el.animate).not.toHaveBeenCalled()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { LEAVE_MS, PRESS_MS, thoughtOfRoute, useThoughtPeek } from 'src/composables/thought-peek.js'

let wrapper
function mountPeek () {
  let peek
  wrapper = mount(defineComponent({ setup () { peek = useThoughtPeek(); return () => h('div') } }))
  return peek
}

// A link in the text, laid out at `rect` in the viewport.
function link (route, rect = { left: 40, top: 100, bottom: 120 }) {
  const a = document.createElement('a')
  if (route) a.setAttribute('data-route', route)
  a.textContent = 'a thought'
  const inner = document.createElement('span')
  a.append(inner)
  a.getBoundingClientRect = () => rect
  document.body.append(a)
  return { a, inner }
}
const at = (target) => ({ target, preventDefault: vi.fn() })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('innerWidth', 1024)
  vi.stubGlobal('innerHeight', 768)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('thoughtOfRoute', () => {
  it('reads the thought and its peer from a link route', () => {
    expect(thoughtOfRoute('/t/42?peer=peer-1')).toEqual({ id: '42', peer: 'peer-1' })
    expect(thoughtOfRoute('/t/fourthought%3Astake%3Aabc')).toEqual({ id: 'fourthought:stake:abc', peer: null })
    expect(thoughtOfRoute('/settings')).toBeNull()
    expect(thoughtOfRoute(null)).toBeNull()
  })
})

describe('useThoughtPeek', () => {
  it('shows the thought under a link the mouse rests on, from anywhere inside it', () => {
    const { peek, over } = mountPeek()
    const { inner } = link('/t/42?peer=peer-1')
    over(at(inner))
    expect(peek.value).toEqual({
      id: '42',
      peer: 'peer-1',
      route: '/t/42?peer=peer-1',
      style: { left: '40px', width: '420px', top: '126px' }
    })
  })

  it('keeps the thought shown as the mouse moves over its link', () => {
    const { peek, over } = mountPeek()
    const { a } = link('/t/42')
    over(at(a))
    const shown = peek.value
    over(at(a))
    expect(peek.value).toBe(shown)
  })

  it('shows nothing for a link that is not to a thought, or for other text', () => {
    const { peek, over } = mountPeek()
    over(at(link('/settings').a))
    over(at(link(null).a))
    over(at(document.body))
    over(at(document.createTextNode('text')))
    over({})
    expect(peek.value).toBeNull()
  })

  it('keeps the thought inside the window, and above a link near the bottom', () => {
    const { peek, over, hide } = mountPeek()
    over(at(link('/t/1', { left: 900, top: 700, bottom: 720 }).a))
    expect(peek.value.style).toEqual({ left: '596px', width: '420px', bottom: '74px' })
    hide()
    // In the top half of the window it goes under, even with no room below.
    vi.stubGlobal('innerHeight', 300)
    over(at(link('/t/2', { left: -20, top: 100, bottom: 120 }).a))
    expect(peek.value.style).toEqual({ left: '8px', width: '420px', top: '126px' })
  })

  it('narrows to a narrow window, and assumes a common size when the window has none', () => {
    const { peek, over, hide } = mountPeek()
    vi.stubGlobal('innerWidth', 360)
    over(at(link('/t/1').a))
    expect(peek.value.style.width).toBe('344px')
    hide()
    vi.stubGlobal('innerWidth', 0)
    vi.stubGlobal('innerHeight', 0)
    over(at(link('/t/2', { left: 900, top: 700, bottom: 720 }).a))
    expect(peek.value.style).toEqual({ left: '596px', width: '420px', bottom: '74px' })
  })

  it('goes a moment after the mouse leaves the link, unless it moves onto the thought', () => {
    const { peek, over, out, stay, leave } = mountPeek()
    const { a } = link('/t/42')
    over(at(a))
    out(at(a))
    stay()
    vi.advanceTimersByTime(LEAVE_MS)
    expect(peek.value).not.toBeNull()
    leave()
    vi.advanceTimersByTime(LEAVE_MS - 1)
    expect(peek.value).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(peek.value).toBeNull()
    over(at(a))
    out(at(a))
    vi.advanceTimersByTime(LEAVE_MS)
    expect(peek.value).toBeNull()
  })

  it('pays no heed to the mouse leaving other text, or a link with nothing shown', () => {
    const { peek, over, out } = mountPeek()
    const { a } = link('/t/42')
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    out(at(a))
    over(at(a))
    clear.mockClear()
    out(at(document.body))
    expect(clear).not.toHaveBeenCalled()
    vi.advanceTimersByTime(LEAVE_MS)
    expect(peek.value).not.toBeNull()
  })

  it('shows the thought above a link pressed with a finger, and ignores the mouse events the tap makes', () => {
    const { peek, over, pressStart, pressEnd, swallowClick } = mountPeek()
    const { a } = link('/t/42', { left: 40, top: 400, bottom: 420 })
    pressStart(at(a))
    vi.advanceTimersByTime(PRESS_MS - 1)
    expect(peek.value).toBeNull()
    over(at(a))
    expect(peek.value).toBeNull()
    vi.advanceTimersByTime(1)
    expect(peek.value.style).toEqual({ left: '40px', width: '420px', bottom: '374px' })
    pressEnd()
    expect(peek.value).toBeNull()
    // The click that ends the press does not follow the link; a later one does.
    const click = at(a)
    expect(swallowClick(click)).toBe(true)
    expect(click.preventDefault).toHaveBeenCalled()
    expect(swallowClick(at(a))).toBe(false)
    // A mouse a while after the tap shows it again.
    vi.advanceTimersByTime(1000)
    over(at(a))
    expect(peek.value).not.toBeNull()
  })

  it('shows a pressed link near the top under it', () => {
    const { peek, pressStart } = mountPeek()
    pressStart(at(link('/t/42').a))
    vi.advanceTimersByTime(PRESS_MS)
    expect(peek.value.style.top).toBe('126px')
  })

  it('shows nothing for a tap, a press off a link, or a press that moves away', () => {
    const { peek, over, pressStart, pressEnd, pressCancel, swallowClick } = mountPeek()
    const { a } = link('/t/42')
    pressStart(at(a))
    pressEnd()
    pressStart(at(document.body))
    vi.advanceTimersByTime(PRESS_MS)
    expect(peek.value).toBeNull()
    expect(swallowClick(at(a))).toBe(false)
    pressStart(at(a))
    pressCancel()
    vi.advanceTimersByTime(PRESS_MS)
    expect(peek.value).toBeNull()
    // A press that showed it and then moved away hides it.
    pressStart(at(a))
    vi.advanceTimersByTime(PRESS_MS)
    expect(peek.value).not.toBeNull()
    pressCancel()
    expect(peek.value).toBeNull()
    vi.advanceTimersByTime(1000)
    over(at(a))
    expect(peek.value).not.toBeNull()
  })

  it("keeps the browser's link menu off a long press on a link only", () => {
    const { menu } = mountPeek()
    const onLink = at(link('/t/42').inner)
    menu(onLink)
    expect(onLink.preventDefault).toHaveBeenCalled()
    const elsewhere = at(document.body)
    menu(elsewhere)
    expect(elsewhere.preventDefault).not.toHaveBeenCalled()
  })

  it('shows nothing once unmounted', () => {
    const { peek, pressStart } = mountPeek()
    pressStart(at(link('/t/42').a))
    wrapper.unmount()
    wrapper = null
    vi.advanceTimersByTime(PRESS_MS)
    expect(peek.value).toBeNull()
  })
})

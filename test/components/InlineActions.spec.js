import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSlideTransition } from 'quasar'
import { plugins } from '../helpers/app.js'
import InlineActions, { revealBy } from 'src/components/InlineActions.vue'

installQuasarPlugin()

const stubs = { VotePanel: true, ThoughtComposer: true }
const box = (top, bottom) => ({ getBoundingClientRect: () => ({ top, bottom }) })

/** A page 800px high with a 50px header and, unless `footer` is false, a 60px footer nav. */
function page ({ footer = true, keyboardTop = null } = {}) {
  vi.stubGlobal('innerHeight', 800)
  vi.stubGlobal('visualViewport', keyboardTop === null ? undefined : Object.assign(new EventTarget(), { offsetTop: 0, height: keyboardTop }))
  vi.spyOn(document, 'querySelector').mockImplementation((selector) =>
    selector === '.q-header' ? box(0, 50) : selector === '.q-footer' ? (footer ? box(740, 800) : null) : null)
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('revealBy', () => {
  it('scrolls a form up so its bottom clears the footer nav', () => {
    page()
    expect(revealBy(box(600, 780))).toBe(780 - (740 - 12))
  })

  it('clears a phone keyboard, which sits above the footer', () => {
    page({ keyboardTop: 400 })
    expect(revealBy(box(300, 500))).toBe(500 - (400 - 12))
  })

  it('keeps a form taller than the room top-first, and leaves one in view alone', () => {
    page()
    expect(revealBy(box(300, 1200))).toBe(300 - (50 + 12))
    expect(revealBy(box(100, 400))).toBe(0)
  })

  it('scrolls down to a form under the header', () => {
    page({ footer: false })
    expect(revealBy(box(20, 200))).toBe(20 - 62)
  })
})

describe('InlineActions', () => {
  it('scrolls the page once a form has slid open', () => {
    page()
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const wrapper = mount(InlineActions, { props: { entry: { id: 1 }, replying: true }, global: { plugins: plugins(), stubs } })
    vi.spyOn(wrapper.find('[data-test="inline-reply"]').element, 'getBoundingClientRect').mockReturnValue({ top: 600, bottom: 780 })
    wrapper.findAllComponents(QSlideTransition)[1].vm.$emit('show')
    expect(scrollBy).toHaveBeenCalledWith({ top: 52, behavior: 'smooth' })
  })

  it('reveals the open form again when the keyboard shrinks the viewport, until unmounted', () => {
    page({ keyboardTop: 400 })
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const wrapper = mount(InlineActions, { props: { entry: { id: 1 }, voting: true }, global: { plugins: plugins(), stubs } })
    vi.spyOn(wrapper.find('[data-test="inline-vote"]').element, 'getBoundingClientRect').mockReturnValue({ top: 300, bottom: 500 })
    globalThis.visualViewport.dispatchEvent(new Event('resize'))
    expect(scrollBy).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    globalThis.visualViewport.dispatchEvent(new Event('resize'))
    expect(scrollBy).toHaveBeenCalledTimes(1)
  })
})

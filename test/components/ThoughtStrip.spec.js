import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import ThoughtStrip from 'src/components/ThoughtStrip.vue'

installQuasarPlugin()
afterEach(() => vi.restoreAllMocks())

describe('ThoughtStrip', () => {
  it('eases between one line and the whole text, without fading it', async () => {
    // As tall as the text it shows: one line, or the whole of it.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
      return this.querySelector('.thought-strip__text--full') ? 64 : 28
    })
    const animate = vi.fn(() => ({}))
    HTMLElement.prototype.animate = animate
    const wrapper = mount(ThoughtStrip, { props: { oneLine: true }, slots: { default: 'A long thought.' } })
    await wrapper.setProps({ full: true })
    await vi.waitFor(() => expect(animate).toHaveBeenCalled())
    expect(animate.mock.calls[0][0]).toEqual([{ height: '28px' }, { height: '64px' }])
    // Only the strip moves: its text is the same text, shown longer.
    expect(animate.mock.instances.every((el) => el === wrapper.element)).toBe(true)
  })
})

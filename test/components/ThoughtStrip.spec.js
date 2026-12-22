import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref, Suspense } from 'vue'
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

  it('shows its icon and caption above the text, the caption slot over the prop', () => {
    const plain = mount(ThoughtStrip, { props: { type: 'question' }, slots: { default: 'Will it flood?' } })
    expect(plain.find('.thought-strip__icon').exists()).toBe(false)
    expect(plain.find('.text-caption').exists()).toBe(false)
    const captioned = mount(ThoughtStrip, { props: { icon: 'mdi-help', caption: 'Alice asked', full: true }, slots: { default: 'Will it flood?' } })
    expect(captioned.find('.thought-strip__icon').classes()).toContain('thought-strip__icon--top')
    expect(captioned.find('.text-caption').text()).toBe('Alice asked')
    const slotted = mount(ThoughtStrip, { props: { caption: 'Unused' }, slots: { default: 'Will it flood?', caption: '<b>Reply to Alice</b>' } })
    expect(slotted.find('.text-caption').text()).toBe('Reply to Alice')
  })

  it('does not ease while it is not yet on the page', async () => {
    const animate = vi.fn(() => ({}))
    HTMLElement.prototype.animate = animate
    // An async sibling holds the strip back, unplaced, until it resolves.
    let ready
    const Later = defineComponent({
      async setup () {
        await new Promise((resolve) => { ready = resolve })
        return () => h('p', 'Later')
      }
    })
    const full = ref(false)
    const wrapper = mount({
      render: () => h(Suspense, null, { default: () => h('div', [h(ThoughtStrip, { full: full.value }, () => 'A long thought.'), h(Later)]) })
    })
    full.value = true
    await flushPromises()
    expect(animate).not.toHaveBeenCalled()
    ready()
    await flushPromises()
    expect(wrapper.find('.thought-strip__text--full').text()).toBe('A long thought.')
    expect(animate).not.toHaveBeenCalled()
  })
})

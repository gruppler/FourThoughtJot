import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { plugins, resetApp } from '../helpers/app.js'
import UndoToast from 'src/components/UndoToast.vue'

installQuasarPlugin()
beforeEach(() => vi.useFakeTimers())
enableAutoUnmount(afterEach)
afterEach(resetApp)

/** The toast, following its v-model as a parent would. */
function mountToast (props = {}) {
  const wrapper = mount(UndoToast, {
    props: {
      modelValue: true,
      message: 'Vote removed',
      duration: 1000,
      'onUpdate:modelValue': (open) => wrapper.setProps({ modelValue: open }),
      ...props
    },
    attrs: { 'data-test': 'toast' },
    global: { plugins: plugins() }
  })
  return wrapper
}

const toast = (wrapper) => wrapper.find('[data-test="toast"]')
const timer = (wrapper) => wrapper.find('.undo-toast__timer').attributes('style')

describe('UndoToast', () => {
  it('shows its message and closes once its time runs out, without undoing', async () => {
    const wrapper = mountToast()
    expect(toast(wrapper).text()).toContain('Vote removed')
    expect(toast(wrapper).attributes('role')).toBe('status')
    expect(timer(wrapper)).toContain('animation-duration: 1000ms')
    await vi.advanceTimersByTimeAsync(999)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    expect(wrapper.emitted('undo')).toBeUndefined()
    expect(toast(wrapper).exists()).toBe(false)
  })

  it('undoes and closes at once on Undo', async () => {
    const wrapper = mountToast()
    await wrapper.find('[data-test="toast-undo"]').trigger('click')
    expect(wrapper.emitted('undo')).toEqual([[]])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    // The time no longer runs.
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
  })

  it('stops the time while pointed at, and goes on with what was left', async () => {
    const wrapper = mountToast()
    await vi.advanceTimersByTimeAsync(400)
    await toast(wrapper).trigger('mouseenter')
    expect(timer(wrapper)).toContain('animation-play-state: paused')
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await toast(wrapper).trigger('mouseleave')
    expect(timer(wrapper)).toContain('animation-play-state: running')
    await vi.advanceTimersByTimeAsync(599)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('stops the time while focused, once however often focus moves inside it', async () => {
    const wrapper = mountToast()
    await vi.advanceTimersByTimeAsync(300)
    await toast(wrapper).trigger('focusin')
    await vi.advanceTimersByTimeAsync(200)
    // Focus moving to the Undo button inside keeps the time it had left.
    await toast(wrapper).trigger('focusin')
    await vi.advanceTimersByTimeAsync(5000)
    await toast(wrapper).trigger('focusout')
    // A second focusout, already running, changes nothing.
    await toast(wrapper).trigger('focusout')
    await vi.advanceTimersByTimeAsync(699)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('does not start the time again once closed while paused', async () => {
    const wrapper = mountToast()
    await toast(wrapper).trigger('mouseenter')
    const el = toast(wrapper)
    await wrapper.setProps({ modelValue: false })
    await el.trigger('mouseleave')
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('runs no time after Undo, even while still shown', async () => {
    const wrapper = mountToast({ 'onUpdate:modelValue': () => {} })
    await wrapper.find('[data-test="toast-undo"]').trigger('click')
    await toast(wrapper).trigger('mouseenter')
    expect(timer(wrapper)).toContain('animation-play-state: running')
    await toast(wrapper).trigger('mouseleave')
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('starts the whole time again for a new offer', async () => {
    const wrapper = mountToast({ offer: 'a' })
    await vi.advanceTimersByTimeAsync(800)
    await wrapper.setProps({ offer: 'b' })
    await vi.advanceTimersByTimeAsync(999)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('shows nothing and runs no time while closed, until offered', async () => {
    const wrapper = mountToast({ modelValue: false })
    expect(toast(wrapper).exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await wrapper.setProps({ modelValue: true })
    expect(toast(wrapper).exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('stops the time when it goes away', async () => {
    const wrapper = mountToast()
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QRange } from 'quasar'
import { plugins } from '../helpers/app.js'
import TimelineRange from 'src/components/TimelineRange.vue'

installQuasarPlugin()

const mountRange = (props) => mount(TimelineRange, {
  props: { min: '2026-12-01T12:00:00', max: '2026-12-11T08:00:00', ...props },
  global: { plugins: plugins() }
})

describe('TimelineRange', () => {
  it('spans the days from the first thought to the last, whole range by default', () => {
    const wrapper = mountRange()
    expect(wrapper.findComponent(QRange).props('max')).toBe(10)
    expect(wrapper.findComponent(QRange).props('modelValue')).toEqual({ min: 0, max: 10 })
    expect(wrapper.find('[data-test="timeline-start"]').text()).toBe('2026-12-01')
    expect(wrapper.find('[data-test="timeline-end"]').text()).toBe('2026-12-11')
  })

  it('places the handles at the chosen days', () => {
    const wrapper = mountRange({ dateStart: '2026-12-03', dateEnd: '2026-12-08' })
    expect(wrapper.findComponent(QRange).props('modelValue')).toEqual({ min: 2, max: 7 })
  })

  it('emits whole days on release, an end left at its limit staying open', () => {
    const wrapper = mountRange()
    wrapper.findComponent(QRange).vm.$emit('change', { min: 2, max: 10 })
    wrapper.findComponent(QRange).vm.$emit('change', { min: 0, max: 5 })
    expect(wrapper.emitted('change')).toEqual([[{ dateStart: '2026-12-03', dateEnd: '' }], [{ dateStart: '', dateEnd: '2026-12-06' }]])
  })

  it('names the days under the handles while they move, emitting only on release', async () => {
    const wrapper = mountRange()
    wrapper.findComponent(QRange).vm.$emit('update:modelValue', { min: 3, max: 9 })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="timeline-start"]').text()).toBe('2026-12-04')
    expect(wrapper.find('[data-test="timeline-end"]').text()).toBe('2026-12-10')
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('clears both ends with All time, offered only when narrowed', async () => {
    const wrapper = mountRange()
    expect(wrapper.find('[data-test="timeline-all"]').attributes('disabled')).toBeDefined()
    await wrapper.setProps({ dateStart: '2026-12-03' })
    await wrapper.find('[data-test="timeline-all"]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([[{ dateStart: '', dateEnd: '' }]])
  })

  it('says so when the range is not known', () => {
    const wrapper = mountRange({ min: '', max: '' })
    expect(wrapper.find('[data-test="timeline-unknown"]').exists()).toBe(true)
  })

  it('still starts at the first thought\'s day when the last one\'s is unreadable', () => {
    const wrapper = mountRange({ max: 'not a time' })
    expect(wrapper.find('[data-test="timeline-unknown"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="timeline-start"]').text()).toBe('2026-12-01')
  })

  it('names the one day when every thought is from it', () => {
    const wrapper = mountRange({ min: '2026-12-13T09:00:00', max: '2026-12-13T16:00:00' })
    expect(wrapper.find('[data-test="timeline-one-day"]').text()).toBe('All thoughts are from 2026-12-13')
    expect(wrapper.findComponent(QRange).exists()).toBe(false)
  })
})


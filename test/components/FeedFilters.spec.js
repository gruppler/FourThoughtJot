import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSelect } from 'quasar'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { DEFAULT_FILTERS, useFeedStore } from 'src/stores/feed.js'
import FeedFilters from 'src/components/FeedFilters.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const mountFilters = (filters = DEFAULT_FILTERS) =>
  mount(FeedFilters, { props: { filters }, global: { plugins: plugins() } })

const select = (wrapper, name) => wrapper.findAllComponents(QSelect).find((c) => c.vm.$attrs['data-test'] === name)
const labels = (component) => component.props('options').map((o) => o.label)

describe('FeedFilters', () => {
  it('debounces the search by 300 ms', async () => {
    vi.useFakeTimers()
    const wrapper = mountFilters()
    const input = wrapper.find('[data-test="q"]')
    await input.setValue('ri')
    await input.setValue('river')
    vi.advanceTimersByTime(299)
    expect(wrapper.emitted('change')).toBeUndefined()
    vi.advanceTimersByTime(1)
    expect(wrapper.emitted('change')).toEqual([[{ q: 'river' }]])
  })

  it('sends a cleared search as empty', async () => {
    vi.useFakeTimers()
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, q: 'river' })
    expect(wrapper.find('[data-test="q"]').element.value).toBe('river')
    wrapper.findComponent({ name: 'QInput' }).vm.$emit('update:modelValue', null)
    vi.advanceTimersByTime(300)
    expect(wrapper.emitted('change')).toEqual([[{ q: '' }]])
  })

  it('follows the search set from outside, dropping a pending one', async () => {
    vi.useFakeTimers()
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, q: 'river' })
    await wrapper.find('[data-test="q"]').setValue('rive')
    await wrapper.setProps({ filters: { ...DEFAULT_FILTERS } })
    expect(wrapper.find('[data-test="q"]').element.value).toBe('')
    vi.advanceTimersByTime(300)
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('clears the search after a feed reset', async () => {
    const feed = useFeedStore()
    feed.filters = { ...DEFAULT_FILTERS, q: 'river' }
    const wrapper = mount({
      components: { FeedFilters },
      setup: () => ({ feed }),
      template: '<feed-filters :filters="feed.filters" />'
    }, { global: { plugins: plugins() } })
    expect(wrapper.find('[data-test="q"]').element.value).toBe('river')
    feed.reset()
    await nextTick()
    expect(wrapper.find('[data-test="q"]').element.value).toBe('')
  })

  it('drops a pending search on unmount', async () => {
    vi.useFakeTimers()
    const wrapper = mountFilters()
    await wrapper.find('[data-test="q"]').setValue('river')
    wrapper.unmount()
    vi.advanceTimersByTime(300)
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it.each([
    ['type', ['All types', 'Statement', 'Reflection', 'Prediction', 'Question'], 'question'],
    ['domain', ['All domains', 'General', 'Health', 'Art', 'Finance', 'Research'], 'art'],
    ['tier', ['All tiers', 'Private', 'Local', 'Global'], 'global']
  ])('offers every %s with All first', (name, expected, value) => {
    const wrapper = mountFilters()
    const component = select(wrapper, name)
    expect(labels(component)).toEqual(expected)
    expect(component.props('modelValue')).toBe('')
    component.vm.$emit('update:modelValue', value)
    expect(wrapper.emitted('change')).toEqual([[{ [name]: value }]])
  })

  it('reflects the current filters', () => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, type: 'question', source: 'mine' })
    expect(select(wrapper, 'type').props('modelValue')).toBe('question')
    expect(select(wrapper, 'source').props('modelValue')).toBe('mine')
  })

  it('offers Everyone and Mine as sources without peers', () => {
    const wrapper = mountFilters()
    expect(labels(select(wrapper, 'source'))).toEqual(['Everyone', 'Mine'])
  })

  it.each([
    ['type', 'Type'],
    ['domain', 'Domain'],
    ['tier', 'Tier'],
    ['source', 'Source']
  ])('names the %s select for assistive technology', (name, text) => {
    const wrapper = mountFilters()
    expect(wrapper.find(`[data-test="${name}"]`).attributes('aria-label')).toBe(text)
  })

  it('outlines in the primary colour each select set away from its default', () => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, type: 'question', source: { peer: 'peer-1' } })
    const active = ['type', 'domain', 'tier', 'source']
      .filter((name) => select(wrapper, name).classes('feed-filters__select--active'))
    expect(active).toEqual(['type', 'source'])
  })

  it('keeps every control the same dense outlined height', () => {
    const wrapper = mountFilters()
    const fields = [wrapper.findComponent({ name: 'QInput' }), ...wrapper.findAllComponents(QSelect)]
    expect(fields).toHaveLength(5)
    for (const field of fields) expect([field.props('dense'), field.props('outlined')]).toEqual([true, true])
  })

  it('offers each peer as a source, by name or id', async () => {
    useFeedStore().peers = [{ node_id: 'peer-1', name: 'Peer One' }, { node_id: 'peer-2', name: '' }]
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, source: { peer: 'peer-1' } })
    const source = select(wrapper, 'source')
    expect(labels(source)).toEqual(['Everyone', 'Mine', 'Peer One', 'peer-2'])
    expect(source.props('modelValue')).toEqual({ peer: 'peer-1' })
    source.vm.$emit('update:modelValue', { peer: 'peer-2' })
    source.vm.$emit('update:modelValue', 'all')
    expect(wrapper.emitted('change')).toEqual([[{ source: { peer: 'peer-2' } }], [{ source: 'all' }]])
  })
})

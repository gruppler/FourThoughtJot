import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { DEFAULT_FILTERS, useFeedStore } from 'src/stores/feed.js'
import FeedFilters from 'src/components/FeedFilters.vue'
import { iconPath } from '../helpers/icon.js'
import ICONS from 'src/icons.js'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  return resetApp()
})

const mountFilters = (filters = DEFAULT_FILTERS) =>
  mount(FeedFilters, { props: { filters }, attachTo: document.body, global: { plugins: plugins() } })

/** Opens a filter's menu and returns its items. */
async function menu (wrapper, name) {
  await wrapper.find(`[data-test="${name}"]`).trigger('click')
  await vi.waitFor(() => expect(document.body.querySelector(`[data-test="${name}-options"]`)).not.toBeNull())
  return [...document.body.querySelectorAll(`[data-test="${name}-options"] [data-test="${name}-option"]`)]
}
/** The text of the tooltip inside `el`, once shown. */
async function tooltip (el) {
  el.findComponent(QTooltip).vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  return document.body.querySelector('.q-tooltip').textContent.trim()
}
const labels = (items) => items.map((item) => item.textContent.trim())
const selected = (items) => labels(items.filter((item) => item.classList.contains('q-item--active')))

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
    ['type', ['All types', 'Statement', 'Reflection', 'Prediction', 'Question'], 'Question', 'question'],
    ['domain', ['All domains', 'General', 'Health', 'Art', 'Finance', 'Research'], 'Art', 'art'],
    ['tier', ['All tiers', 'Private', 'Local', 'Global'], 'Global', 'global']
  ])('offers every %s with All first', async (name, expected, label, value) => {
    const wrapper = mountFilters()
    const items = await menu(wrapper, name)
    expect(labels(items)).toEqual(expected)
    expect(selected(items)).toEqual([expected[0]])
    items.find((item) => item.textContent.trim() === label).click()
    expect(wrapper.emitted('change')).toEqual([[{ [name]: value }]])
  })

  it('marks the current choice in each menu', async () => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, type: 'question', source: 'mine' })
    expect(selected(await menu(wrapper, 'type'))).toEqual(['Question'])
  })

  it('offers Everyone and Mine as sources without peers', async () => {
    const wrapper = mountFilters()
    expect(labels(await menu(wrapper, 'source'))).toEqual(['Everyone', 'Mine'])
  })

  it.each([
    ['type', {}, 'Type: All types'],
    ['domain', { domain: 'art' }, 'Domain: Art'],
    ['tier', {}, 'Tier: All tiers'],
    ['source', { source: 'mine' }, 'Source: Mine']
  ])('names the %s filter and its value for assistive technology', (name, filters, text) => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, ...filters })
    expect(wrapper.find(`[data-test="${name}"]`).attributes('aria-label')).toBe(text)
  })

  it('fills each filter set away from its default, showing the chosen option\'s icon', () => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, type: 'question', source: { peer: 'peer-1' } })
    const active = ['type', 'domain', 'tier', 'source']
      .filter((name) => wrapper.find(`[data-test="${name}"]`).classes('feed-filters__select--active'))
    expect(active).toEqual(['type', 'source'])
    expect(iconPath(wrapper.find('[data-test="type"] .q-icon'))).toBe(ICONS.question)
    expect(iconPath(wrapper.find('[data-test="domain"] .q-icon'))).toBe(ICONS.domain)
  })

  it('offers each peer as a source, by name or id', async () => {
    useFeedStore().peers = [{ node_id: 'peer-1', name: 'Peer One' }, { node_id: 'peer-2', name: '' }]
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, source: { peer: 'peer-1' } })
    const items = await menu(wrapper, 'source')
    expect(labels(items)).toEqual(['Everyone', 'This node', 'Mine', 'Peer One', 'peer-2'])
    expect(selected(items)).toEqual(['Peer One'])
    items[4].click()
    expect(wrapper.emitted('change')).toEqual([[{ source: { peer: 'peer-2' }, group: '' }]])
  })

  it('names a filter and its value in its tooltip', async () => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, tier: 'global' })
    expect(await tooltip(wrapper.find('[data-test="tier"]'))).toBe('Tier: Global')
  })

  it.each([
    [{}, 'Timeline: all time', false],
    [{ dateStart: '2026-01-01', dateEnd: '2026-06-30' }, 'Timeline: 2026-01-01 to 2026-06-30', true],
    [{ dateStart: '2026-01-01' }, 'Timeline: 2026-01-01 to today', true],
    [{ dateEnd: '2026-06-30' }, 'Timeline: the start to 2026-06-30', true]
  ])('names the timeline\'s range %o for assistive technology and in its tooltip', async (filters, text, active) => {
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, ...filters })
    const button = wrapper.find('[data-test="timeline"]')
    expect(button.attributes('aria-label')).toBe(text)
    expect(button.classes('feed-filters__select--active')).toBe(active)
    expect(await tooltip(button)).toBe(text)
  })

  it('reads the source\'s range when the timeline opens, and passes its choice on', async () => {
    const feed = useFeedStore()
    const loadRange = vi.spyOn(feed, 'loadRange').mockResolvedValue()
    feed.range = { min: '2026-01-01T00:00:00Z', max: '2026-12-01T00:00:00Z' }
    const wrapper = mountFilters({ ...DEFAULT_FILTERS, dateStart: '2026-02-01' })
    await wrapper.find('[data-test="timeline"]').trigger('click')
    expect(loadRange).toHaveBeenCalledTimes(1)
    const range = wrapper.findComponent({ name: 'TimelineRange' })
    await vi.waitFor(() => expect(range.exists()).toBe(true))
    expect(range.props()).toMatchObject({ min: '2026-01-01T00:00:00Z', max: '2026-12-01T00:00:00Z', dateStart: '2026-02-01', dateEnd: '' })
    range.vm.$emit('change', { dateStart: '2026-03-01', dateEnd: '' })
    expect(wrapper.emitted('change')).toEqual([[{ dateStart: '2026-03-01', dateEnd: '' }]])
  })

  it('shows the speaker filtered by, by name or id, and shows everyone again when removed', async () => {
    const named = mountFilters({ ...DEFAULT_FILTERS, speaker: 'spk-reader', speakerName: 'Reader' })
    expect(named.find('[data-test="speaker-filter"]').text()).toContain('By Reader')
    const bare = mountFilters({ ...DEFAULT_FILTERS, speaker: 'spk-reader', speakerName: '' })
    const chip = bare.find('[data-test="speaker-filter"]')
    expect(chip.text()).toContain('By spk-reader')
    await chip.find('[aria-label="Show everyone"]').trigger('click')
    expect(bare.emitted('change')).toEqual([[{ speaker: '', speakerName: '' }]])
    expect(mountFilters().find('[data-test="speaker-filter"]').exists()).toBe(false)
  })
})

describe('FeedFilters speaker groups', () => {
  const group = { id: 'group:r', name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] }
  const actions = () => [...document.body.querySelectorAll('[data-test="source-options"] [data-test^="group-"]')].map((el) => el.dataset.test)

  async function signedIn (filters = DEFAULT_FILTERS) {
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    const { useSpeakerGroupsStore } = await import('src/stores/speaker-groups.js')
    rhizome.signIn('alice')
    rhizome.state.speakerGroups.alice = [group]
    await useSessionStore().init()
    const wrapper = mountFilters(filters)
    await vi.waitFor(() => expect(useSpeakerGroupsStore().groups).toHaveLength(1))
    return wrapper
  }

  it('offers the saved groups as sources, choosing one for everyone\'s thoughts', async () => {
    const wrapper = await signedIn()
    const items = await menu(wrapper, 'source')
    expect(labels(items)).toEqual(['Everyone', 'Mine', 'Readers'])
    expect(actions()).toEqual(['group-custom'])
    items[2].click()
    expect(wrapper.emitted('change')).toEqual([[{ source: 'all', group: 'group:r', speaker: '', speakerName: '' }]])
  })

  it('marks the group chosen, offers to edit it, and Everyone leaves it', async () => {
    const wrapper = await signedIn({ ...DEFAULT_FILTERS, group: 'group:r' })
    const items = await menu(wrapper, 'source')
    expect(selected(items)).toEqual(['Readers'])
    expect(wrapper.find('[data-test="source"]').attributes('aria-label')).toBe('Source: Readers')
    expect(actions()).toEqual(['group-custom', 'group-edit'])
    items[0].click()
    expect(wrapper.emitted('change')).toEqual([[{ source: 'all', group: '' }]])
  })

  const dialog = (wrapper) => wrapper.findComponent({ name: 'SpeakerGroupDialog' })
  const action = (name) => document.body.querySelector(`[data-test="source-options"] [data-test="${name}"]`)

  it('opens a new group from Custom…, and shows it once saved', async () => {
    const wrapper = await signedIn()
    expect(dialog(wrapper).props()).toMatchObject({ modelValue: false, group: null })
    await menu(wrapper, 'source')
    action('group-custom').click()
    await vi.waitFor(() => expect(dialog(wrapper).props('modelValue')).toBe(true))
    expect(dialog(wrapper).props('group')).toBeNull()
    dialog(wrapper).vm.$emit('saved', { id: 'group:new', name: 'New', speakers: [] })
    await vi.waitFor(() => expect(wrapper.emitted('change')).toEqual([[{ source: 'all', group: 'group:new', speaker: '', speakerName: '' }]]))
    expect(dialog(wrapper).props('modelValue')).toBe(false)
  })

  it('closes the dialog and leaves the filter when the node gave no saved group back', async () => {
    const wrapper = await signedIn()
    await menu(wrapper, 'source')
    action('group-custom').click()
    await vi.waitFor(() => expect(dialog(wrapper).props('modelValue')).toBe(true))
    dialog(wrapper).vm.$emit('saved', null)
    await vi.waitFor(() => expect(dialog(wrapper).props('modelValue')).toBe(false))
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('edits the chosen group, and shows everyone\'s again once it is deleted', async () => {
    const wrapper = await signedIn({ ...DEFAULT_FILTERS, group: 'group:r' })
    await menu(wrapper, 'source')
    action('group-edit').click()
    await vi.waitFor(() => expect(dialog(wrapper).props('modelValue')).toBe(true))
    expect(dialog(wrapper).props('group')).toEqual(group)
    dialog(wrapper).vm.$emit('deleted', 'group:r')
    await vi.waitFor(() => expect(wrapper.emitted('change')).toEqual([[{ group: '' }]]))
    expect(dialog(wrapper).props('modelValue')).toBe(false)
  })

  it('keeps the filter when another group is deleted', async () => {
    const wrapper = await signedIn({ ...DEFAULT_FILTERS, group: 'group:r' })
    await menu(wrapper, 'source')
    action('group-custom').click()
    await vi.waitFor(() => expect(dialog(wrapper).props('modelValue')).toBe(true))
    dialog(wrapper).vm.$emit('deleted', 'group:other')
    await vi.waitFor(() => expect(dialog(wrapper).props('modelValue')).toBe(false))
    expect(wrapper.emitted('change')).toBeUndefined()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { QTooltip } from 'quasar'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { NODE } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import ICONS from 'src/icons.js'
import ReferencePicker from 'src/components/ReferencePicker.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function mountPicker (path = '/', options = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  await useComposerStore().load()
  const router = memoryRouter([{ path: '/:any(.*)*', component: { template: '<div />' } }])
  await router.push(path)
  const wrapper = mount(ReferencePicker, { ...options, global: { plugins: plugins(router) } })
  await flushPromises()
  return wrapper
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const chips = (wrapper) => wrapper.findAll('.thought-reference')
const removeIcons = (wrapper) => wrapper.findAll('[data-test="reference-remove"]')

async function paste (wrapper, text, how = 'click') {
  if (!find(wrapper, 'reference-input').exists()) await find(wrapper, 'reference-picker-open').trigger('click')
  await find(wrapper, 'reference-input').setValue(text)
  if (how === 'click') await find(wrapper, 'reference-add').trigger('click')
  else await find(wrapper, 'reference-input').trigger('keydown', { key: 'Enter' })
  await flushPromises()
}

describe('ReferencePicker', () => {
  it('adds a pasted id and shows its preview', async () => {
    const wrapper = await mountPicker()
    const reference = vi.spyOn(useRhizome(), 'reference')
    await paste(wrapper, '1')
    await vi.waitFor(() => expect(chips(wrapper)[0].text()).toContain('The river is rising.'))
    expect(useComposerStore().draft.references).toEqual([{ id: 1, preview: 'The river is rising.', type: 'statement' }])
    expect(reference).toHaveBeenCalledWith(1, undefined)
    expect(find(wrapper, 'reference-input').exists()).toBe(false)
    expect(find(wrapper, 'reference-picker-open').exists()).toBe(true)
  })

  it('is one small button until asked for a reference', async () => {
    const wrapper = await mountPicker()
    expect(find(wrapper, 'reference-input').exists()).toBe(false)
    expect(find(wrapper, 'reference-picker-open').text()).toBe('Add reference')
    await find(wrapper, 'reference-picker-open').trigger('click')
    expect(find(wrapper, 'reference-input').exists()).toBe(true)
    expect(find(wrapper, 'reference-picker-open').exists()).toBe(false)
  })

  it.each([
    ['its close button', (wrapper) => find(wrapper, 'reference-close').trigger('click')],
    ['Escape', (wrapper) => find(wrapper, 'reference-input').trigger('keydown', { key: 'Escape' })]
  ])('closes the input with %s, dropping what was typed', async (_, close) => {
    const wrapper = await mountPicker()
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('half')
    await close(wrapper)
    expect(find(wrapper, 'reference-input').exists()).toBe(false)
    await find(wrapper, 'reference-picker-open').trigger('click')
    expect(find(wrapper, 'reference-input').element.value).toBe('')
    expect(useComposerStore().draft.references).toEqual([])
  })

  it('adds a thread URL on Enter', async () => {
    const wrapper = await mountPicker()
    await paste(wrapper, `${NODE}/t/2?x=1`, 'enter')
    await vi.waitFor(() => expect(chips(wrapper)[0].text()).toContain('It rose a metre overnight.'))
    expect(useComposerStore().draft.references[0].id).toBe(2)
  })

  it('keeps an unavailable reference and says so', async () => {
    const wrapper = await mountPicker()
    await paste(wrapper, '999')
    await vi.waitFor(() => expect(find(wrapper, 'reference-unavailable').text()).toBe('Reference unavailable'))
    await find(wrapper, 'reference-unavailable').trigger('click')
    expect(find(wrapper, 'reference-why').text()).toContain('999')
    expect(useComposerStore().draft.references).toEqual([{ id: 999 }])
  })

  it('shows the bare id while the preview loads', async () => {
    const wrapper = await mountPicker()
    vi.spyOn(useRhizome(), 'reference').mockReturnValue(new Promise(() => {}))
    await paste(wrapper, 'fourthought:stake:node.test:7')
    expect(chips(wrapper)[0].text()).toBe('#fourthought:stake:node.test:7')
  })

  it('finds thoughts by their words, as the chat does, and adds the one chosen', async () => {
    const wrapper = await mountPicker()
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('river')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]').map((o) => o.text())).toContain('The river is rising.'))
    const option = wrapper.findAll('[data-test="reference-option"]').find((o) => o.text() === 'The river is rising.')
    await option.trigger('click')
    await flushPromises()
    expect(useComposerStore().draft.references).toEqual([{ id: 1, preview: 'The river is rising.', type: 'statement' }])
    expect(find(wrapper, 'reference-input').exists()).toBe(false)
  })

  it('leaves out what is referenced already, and takes the first found on Enter', async () => {
    const wrapper = await mountPicker()
    useComposerStore().addReference({ id: 1, preview: 'The river is rising.', type: 'statement' })
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('e')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]').length).toBeGreaterThan(0))
    expect(wrapper.findAll('[data-test="reference-option"]').map((o) => o.text())).not.toContain('The river is rising.')
    await find(wrapper, 'reference-input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const ids = useComposerStore().draft.references.map((r) => r.id)
    expect(ids).toHaveLength(2)
    expect(ids[1]).not.toBe(1)
  })

  it('leaves votes out of what it finds', async () => {
    const wrapper = await mountPicker()
    const list = vi.spyOn(useRhizome(), 'list').mockResolvedValue({
      entries: [
        { id: 40, type: 'statement', thought: 'The river is rising.', assessment_of: 1 },
        { id: 1, type: 'statement', thought: 'The river is rising.' }
      ]
    })
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('river')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]')).toHaveLength(1))
    await wrapper.findAll('[data-test="reference-option"]')[0].trigger('click')
    expect(useComposerStore().draft.references.map((r) => r.id)).toEqual([1])
    expect(list.mock.calls[0][0].limit).toBeGreaterThan(6)
  })

  it('finds thoughts by meaning where the node offers it, in its order', async () => {
    rhizome.state.features = ['semantic_search']
    rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 50, thought: 'The choir learned a new song.', reply_to: null })
    const wrapper = await mountPicker()
    const list = vi.spyOn(useRhizome(), 'list')
    await find(wrapper, 'reference-picker-open').trigger('click')
    // No thought holds the word: the fake node ranks by meaning as Rhizome does.
    await find(wrapper, 'reference-input').setValue('melody')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]').length).toBeGreaterThan(0))
    expect(wrapper.findAll('[data-test="reference-option"]')[0].text()).toBe('The choir learned a new song.')
    expect(rhizome.state.searches.at(-1)).toMatchObject({ q: 'melody' })
    expect(list).not.toHaveBeenCalled()
  })

  it('falls back to words when the node cannot search by meaning', async () => {
    rhizome.state.features = ['semantic_search']
    rhizome.state.searchDown = true
    const wrapper = await mountPicker()
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('river')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]').map((o) => o.text())).toContain('The river is rising.'))
    expect(rhizome.state.searches).toHaveLength(1)
  })

  it('says when no thought has those words', async () => {
    const wrapper = await mountPicker()
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('zebra')
    await vi.waitFor(() => expect(find(wrapper, 'reference-none').exists()).toBe(true))
  })

  it('rejects any other URL and adds nothing', async () => {
    const wrapper = await mountPicker()
    await paste(wrapper, 'https://example.com/article')
    expect(wrapper.text()).toContain('Not a thought reference')
    expect(useComposerStore().draft.references).toEqual([])
    await paste(wrapper, '3')
    expect(wrapper.text()).not.toContain('Not a thought reference')
  })

  it('edges each reference in its thought\'s type colour, grey until known', async () => {
    const wrapper = await mountPicker()
    vi.spyOn(useRhizome(), 'reference').mockReturnValue(new Promise(() => {}))
    useComposerStore().addReference({ id: 3, preview: 'Will it flood the town?', type: 'question' })
    useComposerStore().addReference({ id: 9 })
    await flushPromises()
    const strips = chips(wrapper)
    expect(strips[0].attributes('style')).toContain('border-left-color: #7e57c2')
    expect(strips[1].attributes('style')).toContain('rgba(127, 127, 127, 0.5)')
  })

  it('removes a reference with a full-height button, without unfolding it', async () => {
    const wrapper = await mountPicker()
    useComposerStore().addReference({ id: 1, preview: 'Known.' })
    await flushPromises()
    expect(removeIcons(wrapper)[0].classes()).toContain('thought-strip__action')
    await removeIcons(wrapper)[0].trigger('click')
    expect(useComposerStore().draft.references).toEqual([])
  })

  it('unfolds a reference in place, with who staked it and its scores', async () => {
    const wrapper = await mountPicker()
    await paste(wrapper, '1')
    await vi.waitFor(() => expect(chips(wrapper)[0].text()).toContain('The river is rising.'))
    expect(chips(wrapper)[0].attributes('aria-expanded')).toBe('false')
    await chips(wrapper)[0].trigger('click')
    expect(chips(wrapper)[0].attributes('aria-expanded')).toBe('true')
    await vi.waitFor(() => expect(find(wrapper, 'reference-meta').exists()).toBe(true))
  })

  it('opens a reference\'s thread', async () => {
    const wrapper = await mountPicker()
    await paste(wrapper, '1')
    await vi.waitFor(() => expect(find(wrapper, 'reference-open').exists()).toBe(true))
    const router = wrapper.vm.$router
    const push = vi.spyOn(router, 'push')
    await find(wrapper, 'reference-open').trigger('click')
    expect(push.mock.calls[0][0]).toMatchObject({ path: '/t/1' })
  })

  it('opens a reference\'s thread in a tab from the extension\'s popup', async () => {
    const create = vi.fn()
    vi.stubGlobal('chrome', { tabs: { create }, runtime: { getURL: (path) => `chrome-extension://x/${path}` } })
    try {
      const wrapper = await mountPicker('/popup')
      await paste(wrapper, '1')
      await vi.waitFor(() => expect(find(wrapper, 'reference-open').exists()).toBe(true))
      await find(wrapper, 'reference-open').trigger('click')
      expect(create).toHaveBeenCalledWith({ url: expect.stringMatching(/^chrome-extension:\/\/x\/www\/index\.html.*\/t\/1$/) })
      expect(wrapper.vm.$router.currentRoute.value.path).toBe('/popup')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not re-request a reference it already asked for', async () => {
    const wrapper = await mountPicker()
    const reference = vi.spyOn(useRhizome(), 'reference')
    await paste(wrapper, '999')
    await vi.waitFor(() => expect(chips(wrapper)[0].text()).toContain('Reference unavailable'))
    useComposerStore().addReference({ id: 3 })
    await vi.waitFor(() => expect(chips(wrapper)[1].text()).toContain('Will it flood the town?'))
    expect(reference.mock.calls.map(([id]) => id)).toEqual([999, 3])
  })

  it('refers to a peer\'s thought by its portable id, and opens it through the peer', async () => {
    const wrapper = await mountPicker()
    vi.spyOn(useRhizome(), 'list').mockResolvedValue({
      entries: [
        { id: 7, peer_id: 'peer-1', stake_id: 'fourthought:stake:p:7', type: 'question', thought: 'Is the bridge safe?' },
        { id: 8, peer_id: 'peer-1', type: 'reflection', thought: 'The bridge held.' }
      ]
    })
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('bridge')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]')).toHaveLength(2))
    await wrapper.findAll('[data-test="reference-option"]')[0].trigger('click')
    expect(useComposerStore().draft.references).toEqual([
      { id: 'fourthought:stake:p:7', peer_id: 'peer-1', preview: 'Is the bridge safe?', type: 'question' }
    ])
    // Referred to already, it is left out of the next search.
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('bridge')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]').map((o) => o.text())).toEqual(['The bridge held.']))
    await find(wrapper, 'reference-close').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'reference-open').exists()).toBe(true))
    const push = vi.spyOn(wrapper.vm.$router, 'push')
    await find(wrapper, 'reference-open').trigger('click')
    expect(push.mock.calls[0][0]).toMatchObject({ path: '/t/fourthought%3Astake%3Ap%3A7', query: { peer: 'peer-1' } })
  })

  it('shows a found thought without a type or text with the plain reference icon', async () => {
    const wrapper = await mountPicker()
    vi.spyOn(useRhizome(), 'list').mockResolvedValue({ entries: [{ id: 5 }] })
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('anything')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]')).toHaveLength(1))
    const option = wrapper.find('[data-test="reference-option"]')
    expect(option.text()).toBe('')
    expect(option.findComponent({ name: 'QIcon' }).props('name')).toBe(ICONS.reference)
  })

  it.each(['Enter', ' '])('adds a found thought chosen with the keyboard (%j)', async (key) => {
    const wrapper = await mountPicker()
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('river')
    await vi.waitFor(() => expect(wrapper.findAll('[data-test="reference-option"]').map((o) => o.text())).toContain('The river is rising.'))
    const option = wrapper.findAll('[data-test="reference-option"]').find((o) => o.text() === 'The river is rising.')
    await option.trigger('keydown', { key })
    expect(useComposerStore().draft.references).toEqual([{ id: 1, preview: 'The river is rising.', type: 'statement' }])
    expect(find(wrapper, 'reference-input').exists()).toBe(false)
  })

  it('says why the search failed', async () => {
    const wrapper = await mountPicker()
    vi.spyOn(useRhizome(), 'list').mockRejectedValue(new Error('search is down'))
    await find(wrapper, 'reference-picker-open').trigger('click')
    await find(wrapper, 'reference-input').setValue('river')
    await vi.waitFor(() => expect(find(wrapper, 'reference-failed').text()).toBe('search is down'))
  })

  it.each(['Enter', ' '])('keeps a reference folded when its Remove button takes the keyboard (%j)', async (key) => {
    const wrapper = await mountPicker()
    useComposerStore().addReference({ id: 1, preview: 'Known.', type: 'statement' })
    await flushPromises()
    await removeIcons(wrapper)[0].trigger('keydown', { key })
    expect(chips(wrapper)[0].attributes('aria-expanded')).toBe('false')
  })

  it('names the Remove button in a tooltip', async () => {
    const wrapper = await mountPicker('/', { attachTo: document.body })
    useComposerStore().addReference({ id: 1, preview: 'Known.', type: 'statement' })
    await flushPromises()
    removeIcons(wrapper)[0].findComponent(QTooltip).vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Remove'))
    wrapper.unmount()
  })

  it('fills in each reference\'s own preview, leaving the others as they are', async () => {
    const wrapper = await mountPicker()
    useComposerStore().update({ references: [{ id: 1 }, { id: 3 }] })
    await vi.waitFor(() => expect(useComposerStore().draft.references).toEqual([
      { id: 1, preview: 'The river is rising.', type: 'statement' },
      { id: 3, preview: 'Will it flood the town?', type: 'question' }
    ]))
    expect(chips(wrapper)).toHaveLength(2)
  })

  it('keeps a preview\'s type unknown when the node does not say it', async () => {
    const wrapper = await mountPicker()
    vi.spyOn(useRhizome(), 'reference').mockResolvedValue({ entry: { id: 4, thought: 'Untyped.' } })
    useComposerStore().addReference({ id: 4 })
    await vi.waitFor(() => expect(useComposerStore().draft.references).toEqual([{ id: 4, preview: 'Untyped.' }]))
    expect(chips(wrapper)[0].text()).toContain('Untyped.')
  })

  it('stops a search waiting on typing to pause when it goes away', async () => {
    const wrapper = await mountPicker()
    const list = vi.spyOn(useRhizome(), 'list')
    await find(wrapper, 'reference-picker-open').trigger('click')
    vi.useFakeTimers()
    await find(wrapper, 'reference-input').setValue('river')
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(1000)
    expect(list).not.toHaveBeenCalled()
  })
})

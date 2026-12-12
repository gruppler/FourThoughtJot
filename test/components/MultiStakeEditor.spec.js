import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSelect, QSlider } from 'quasar'
import { rhizome, SINGLE_CLAIM_MESSAGE } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import MultiStakeEditor from 'src/components/MultiStakeEditor.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function mountEditor (props = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  await useComposerStore().load()
  const wrapper = mount(MultiStakeEditor, { props, global: { plugins: plugins() } })
  await flushPromises()
  return wrapper
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)
const disabled = (el) => el.attributes('disabled') !== undefined

describe('MultiStakeEditor', () => {
  it('adds, edits and removes rows', async () => {
    const wrapper = await mountEditor()
    const composer = useComposerStore()
    expect(disabled(find(wrapper, 'stake-all'))).toBe(true)
    await find(wrapper, 'add-row').trigger('click')
    await find(wrapper, 'add-row').trigger('click')
    expect(findAll(wrapper, 'row')).toHaveLength(2)

    await findAll(wrapper, 'row-thought')[0].setValue('First.')
    expect(disabled(find(wrapper, 'stake-all'))).toBe(true)
    await findAll(wrapper, 'row-thought')[1].setValue('Second?')
    wrapper.findAllComponents(QSelect)[1].vm.$emit('update:modelValue', 'question')
    const sliders = wrapper.findAllComponents(QSlider)
    sliders[0].vm.$emit('update:modelValue', 0.8)
    sliders[1].vm.$emit('update:modelValue', 0.3)
    await flushPromises()
    expect(composer.multi[0]).toMatchObject({ thought: 'First.', verity: 0.8, valence: 0.3 })
    expect(composer.multi[1]).toMatchObject({ thought: 'Second?', type: 'question' })
    expect(wrapper.findAllComponents(QSlider)[2].props('disable')).toBe(true)
    expect(disabled(find(wrapper, 'stake-all'))).toBe(false)

    await findAll(wrapper, 'remove-row')[0].trigger('click')
    expect(composer.multi.map((r) => r.thought)).toEqual(['Second?'])
    expect(findAll(wrapper, 'row')).toHaveLength(1)
  })

  it('colours each row by its type and the actions by the draft type', async () => {
    const wrapper = await mountEditor()
    const composer = useComposerStore()
    composer.update({ type: 'prediction' })
    composer.addRow()
    composer.updateRow(composer.addRow().key, { type: 'reflection' })
    await flushPromises()
    expect(wrapper.findAllComponents(QSlider).map((s) => s.props('color'))).toEqual(['statement', 'statement', 'reflection', 'reflection'])
    expect(find(wrapper, 'stake-all').classes()).toEqual(expect.arrayContaining(['bg-prediction', 'text-on-prediction']))
    expect(find(wrapper, 'distill').classes()).toEqual(expect.arrayContaining(['q-btn--outline', 'text-prediction-ink']))
    expect(wrapper.findAllComponents({ name: 'QInput' }).find((input) => input.find('[data-test="distill-input"]').exists()).props('color')).toBe('prediction-ink')
  })

  it('distills pasted text into rows', async () => {
    const wrapper = await mountEditor()
    expect(disabled(find(wrapper, 'distill'))).toBe(true)
    await find(wrapper, 'distill-input').setValue('The river rose. Will it flood?')
    await find(wrapper, 'distill').trigger('click')
    await vi.waitFor(() => expect(findAll(wrapper, 'row')).toHaveLength(2))
    expect(findAll(wrapper, 'row-thought')[1].element.value).toBe('Will it flood?')
  })

  it('empties the distill text when the composer is cleared', async () => {
    const wrapper = await mountEditor()
    useComposerStore().mode = 'multi'
    await find(wrapper, 'distill-input').setValue('Pasted text.')
    await useComposerStore().clear()
    await flushPromises()
    expect(find(wrapper, 'distill-input').element.value).toBe('')
  })

  it('stakes all rows and reports the run', async () => {
    const wrapper = await mountEditor()
    await useComposerStore().distill('One. Two.')
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('done')).toHaveLength(1))
    expect(wrapper.emitted('done')[0][0]).toMatchObject({ staked: [{ thought: 'One.' }, { thought: 'Two.' }], failed: null })
  })

  it('shows the failing row error', async () => {
    const wrapper = await mountEditor()
    const composer = useComposerStore()
    composer.addRow()
    composer.updateRow(composer.multi[0].key, { thought: 'Two. Claims.' })
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain(SINGLE_CLAIM_MESSAGE))
  })

  it('reports rows queued offline as done', async () => {
    const wrapper = await mountEditor()
    const composer = useComposerStore()
    composer.addRow()
    composer.updateRow(composer.multi[0].key, { thought: 'Offline.' })
    vi.spyOn(useRhizome(), 'stake').mockRejectedValue(new RhizomeError('network', { message: 'offline' }))
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('done')).toHaveLength(1))
    expect(wrapper.emitted('done')[0][0]).toEqual({ staked: [], queued: 1, failed: null })
    expect(findAll(wrapper, 'row')).toHaveLength(0)
  })

  it('emits nothing when a stake run throws', async () => {
    const wrapper = await mountEditor()
    const composer = useComposerStore()
    composer.addRow()
    composer.updateRow(composer.multi[0].key, { thought: 'Broken.' })
    vi.spyOn(composer, 'stakeMulti').mockRejectedValue(new Error('broken'))
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('done')).toBeUndefined()
  })

  it('makes row thoughts read-only while staking', async () => {
    const wrapper = await mountEditor()
    const composer = useComposerStore()
    composer.addRow()
    composer.updateRow(composer.multi[0].key, { thought: 'Ready.' })
    await flushPromises()
    const input = wrapper.find('[data-test="row-thought"]')
    expect(input.attributes('readonly')).toBeUndefined()
    composer.staking = true
    await flushPromises()
    expect(input.attributes('readonly')).toBeDefined()
  })

  it('cannot stake when disabled', async () => {
    const wrapper = await mountEditor({ disable: true })
    const composer = useComposerStore()
    composer.addRow()
    composer.updateRow(composer.multi[0].key, { thought: 'Ready.' })
    await flushPromises()
    expect(disabled(find(wrapper, 'stake-all'))).toBe(true)
  })
})

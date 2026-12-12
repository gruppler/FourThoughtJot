import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtn, QBtnToggle, QDialog, QSelect, QSlider } from 'quasar'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'
import MultiStakeEditor from 'src/components/MultiStakeEditor.vue'
import ReferencePicker from 'src/components/ReferencePicker.vue'
import ComposerReset from 'src/components/ComposerReset.vue'
import ICONS from 'src/icons.js'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function mountComposer (props = {}, login = 'alice') {
  rhizome.signIn(login)
  await useSessionStore().init()
  const wrapper = mount(ThoughtComposer, { props, global: { plugins: plugins() } })
  await flushPromises()
  return wrapper
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const toggle = (wrapper, name) => wrapper.findAllComponents(QBtnToggle).find((c) => c.attributes('data-test') === name)
const slider = (wrapper, name) => wrapper.findAllComponents(QSlider)[name === 'verity' ? 0 : 1]
const disabled = (el) => el.attributes('disabled') !== undefined

async function type (wrapper, text) {
  await find(wrapper, 'thought').setValue(text)
}

function rightClick (component) {
  const event = new MouseEvent('contextmenu', { cancelable: true, bubbles: true })
  component.element.dispatchEvent(event)
  return event
}

describe('ThoughtComposer', () => {
  it('edits the draft through its controls', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    await type(wrapper, 'The dam held.')
    toggle(wrapper, 'type').vm.$emit('update:modelValue', 'prediction')
    toggle(wrapper, 'tier').vm.$emit('update:modelValue', 'global')
    wrapper.findComponent(QSelect).vm.$emit('update:modelValue', 'health')
    slider(wrapper, 'verity').vm.$emit('update:modelValue', 0.9)
    slider(wrapper, 'valence').vm.$emit('update:modelValue', -0.4)
    await flushPromises()
    expect(composer.draft).toMatchObject({
      thought: 'The dam held.', type: 'prediction', tier: 'global', domain: 'health', verity: 0.9, valence: -0.4
    })
    expect(toggle(wrapper, 'tier').props('options').map((o) => o.value)).toEqual(['private', 'local', 'global'])
    expect(find(wrapper, 'verity-value').text()).toBe('Probably True (90%)')
    expect(find(wrapper, 'valence-value').text()).toBe('Somewhat Bad (-0.40)')
  })

  it('labels the sliders from the label scheme, with the number', async () => {
    const wrapper = await mountComposer()
    expect(find(wrapper, 'verity-value').text()).toBe('Uncertain (50%)')
    expect(find(wrapper, 'valence-value').text()).toBe('Neutral (+0.00)')
    useComposerStore().update({ verity: 0.07, valence: 0.52 })
    await flushPromises()
    expect(find(wrapper, 'verity-value').text()).toBe('Certainly False (7%)')
    expect(find(wrapper, 'valence-value').text()).toBe('Good (+0.52)')
    useComposerStore().update({ valence: -0.004 })
    await flushPromises()
    expect(find(wrapper, 'valence-value').text()).toBe('Neutral (+0.00)')
  })

  it('keeps the number on the dimmed verity pill of a question', async () => {
    const wrapper = await mountComposer()
    useComposerStore().update({ type: 'question', verity: 0.8 })
    await flushPromises()
    expect(find(wrapper, 'verity-block').classes()).toContain('thought-slider--disabled')
    expect(find(wrapper, 'verity-value').text()).toBe('Probably True (80%)')
  })

  it('names each slider and the ends of its range around it', async () => {
    const wrapper = await mountComposer()
    for (const [name, title, low, high] of [['verity', 'Verity', 'False', 'True'], ['valence', 'Valence', 'Harmful', 'Aligned']]) {
      const block = find(wrapper, `${name}-block`)
      expect(block.find('.thought-slider__name').text()).toBe(title)
      expect(block.findAll('.thought-slider__ends span').map((end) => end.text())).toEqual([low, high])
    }
  })

  it.each([
    ['statement', 'on-statement'],
    ['reflection', 'on-reflection'],
    ['prediction', 'on-prediction'],
    ['question', 'on-question']
  ])('colours every control for a %s', async (type, textColor) => {
    const wrapper = await mountComposer()
    useComposerStore().update({ type })
    await flushPromises()
    for (const name of ['type', 'tier', 'mode']) {
      expect(toggle(wrapper, name).props('toggleColor'), name).toBe(type)
      expect(toggle(wrapper, name).props('toggleTextColor'), name).toBe(textColor)
    }
    // Focus lines and labels are foreground, so they take the type's ink.
    expect(wrapper.findComponent({ name: 'QInput' }).props('color')).toBe(`${type}-ink`)
    expect(wrapper.findComponent(QSelect).props('color')).toBe(`${type}-ink`)
    for (const name of ['verity', 'valence']) {
      expect(slider(wrapper, name).props('color')).toBe(type)
      expect(find(wrapper, `${name}-value`).classes()).toEqual(expect.arrayContaining([`bg-${type}`, `text-${textColor}`]))
    }
    expect(find(wrapper, 'stake').classes()).toEqual(expect.arrayContaining([`bg-${type}`, `text-${textColor}`]))
    expect(find(wrapper, 'suggest').classes()).toEqual(expect.arrayContaining(['q-btn--outline', `text-${type}-ink`]))
    expect(find(wrapper, 'suggest').classes()).not.toContain(`text-${type}`)
    expect(find(wrapper, 'reset').classes().filter((name) => name.startsWith('text-'))).toEqual([])
    expect(wrapper.findAllComponents({ name: 'QInput' }).find((input) => input.find('[data-test="reference-input"]').exists()).props('color')).toBe(`${type}-ink`)
    expect(find(wrapper, 'reference-add').classes()).toEqual(expect.arrayContaining([`bg-${type}`, `text-${textColor}`]))
  })

  it('labels the full-width type and tier toggles', async () => {
    const wrapper = await mountComposer()
    expect(toggle(wrapper, 'type').props()).toMatchObject({ spread: true, stack: true })
    expect(toggle(wrapper, 'type').props('options').map((o) => o.label)).toEqual(['Statement', 'Reflection', 'Prediction', 'Question'])
    expect(toggle(wrapper, 'tier').props('spread')).toBe(true)
    expect(toggle(wrapper, 'tier').props('options').map((o) => [o.label, o.icon])).toEqual([
      ['Private', 'private'], ['Local', 'local'], ['Global', 'global']
    ])
  })

  it('shows the domain as General and keeps sending cognicism', async () => {
    const wrapper = await mountComposer()
    const domain = wrapper.findComponent(QSelect)
    expect(domain.props('modelValue')).toBe('cognicism')
    expect(domain.props('options')[0]).toEqual({ value: 'cognicism', label: 'General' })
    expect(domain.text()).toContain('General')
  })

  it('applies a domain chosen in multi mode to every row', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    await composer.distill('One. Two.')
    await flushPromises()
    expect(composer.multi).toHaveLength(2)
    wrapper.findComponent(QSelect).vm.$emit('update:modelValue', 'health')
    await flushPromises()
    expect(composer.draft.domain).toBe('health')
    expect(composer.multi.map((r) => r.domain)).toEqual(['health', 'health'])
  })

  it('puts the domain and the mode switch side by side', async () => {
    const wrapper = await mountComposer()
    const row = find(wrapper, 'domain-mode')
    expect(row.find('[data-test="domain"]').exists()).toBe(true)
    expect(row.find('[data-test="mode"]').exists()).toBe(true)
  })

  it('disables the verity slider for a question', async () => {
    const wrapper = await mountComposer()
    expect(slider(wrapper, 'verity').props('disable')).toBe(false)
    useComposerStore().update({ type: 'question' })
    await flushPromises()
    expect(slider(wrapper, 'verity').props('disable')).toBe(true)
  })

  it('resets a slider to its default on right-click', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    composer.update({ verity: 0.9, valence: 0.8 })
    await flushPromises()
    expect(rightClick(slider(wrapper, 'verity')).defaultPrevented).toBe(true)
    rightClick(slider(wrapper, 'valence'))
    await flushPromises()
    expect(composer.draft).toMatchObject({ verity: 0.5, valence: 0 })
  })

  it('leaves a disabled verity slider alone on right-click', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    composer.update({ verity: 0.9, type: 'question' })
    await flushPromises()
    rightClick(slider(wrapper, 'verity'))
    await flushPromises()
    expect(composer.draft.verity).toBe(0.9)
  })

  it('stakes on Ctrl+Enter and emits staked', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'The dam held.')
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
    expect(wrapper.emitted('staked')[0][0]).toMatchObject({ thought: 'The dam held.' })
    expect(useComposerStore().draft.thought).toBe('')
  })

  it('stakes on Cmd+Enter', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'The dam held.')
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter', metaKey: true })
    await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
  })

  it('does not stake on a plain Enter', async () => {
    const wrapper = await mountComposer()
    const stakeOne = vi.spyOn(useComposerStore(), 'stakeOne')
    await type(wrapper, 'The dam held.')
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(stakeOne).not.toHaveBeenCalled()
  })

  it('stakes from the button', async () => {
    const wrapper = await mountComposer()
    expect(disabled(find(wrapper, 'stake'))).toBe(true)
    await type(wrapper, 'The dam held.')
    expect(disabled(find(wrapper, 'stake'))).toBe(false)
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
  })

  it('disables staking, with the reason, when the account cannot stake', async () => {
    const wrapper = await mountComposer({}, 'reader')
    const stakeOne = vi.spyOn(useComposerStore(), 'stakeOne')
    await type(wrapper, 'The dam held.')
    expect(disabled(find(wrapper, 'stake'))).toBe(true)
    expect(find(wrapper, 'cannot-stake').text()).toBe('Staking is not enabled for this account')
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(stakeOne).not.toHaveBeenCalled()
  })

  it('explains why staking is disabled in multi mode too', async () => {
    const wrapper = await mountComposer({}, 'reader')
    useComposerStore().mode = 'multi'
    await flushPromises()
    expect(wrapper.findComponent(MultiStakeEditor).exists()).toBe(true)
    expect(find(wrapper, 'cannot-stake').text()).toBe('Staking is not enabled for this account')
  })

  it('makes the thought read-only while staking', async () => {
    const wrapper = await mountComposer()
    let release
    server.use(...rhizome({
      'POST /api/fourthought/stake': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ id: 99, thought: 'Slow.' }))
      })
    }))
    await type(wrapper, 'Slow.')
    const input = find(wrapper, 'thought')
    expect(input.attributes('readonly')).toBeUndefined()
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(input.attributes('readonly')).toBeDefined()
    release()
    await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
    expect(input.attributes('readonly')).toBeUndefined()
  })

  it('shows a rejected thought inline and emits nothing', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'One. Two.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Please split this into separate stakes.'))
    expect(wrapper.emitted('staked')).toBeUndefined()
  })

  it('queues the thought when offline, says so and emits queued', async () => {
    const wrapper = await mountComposer()
    server.use(...rhizome({ 'POST /api/fourthought/stake': () => HttpResponse.error() }))
    await type(wrapper, 'Offline.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('queued')).toHaveLength(1))
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(find(wrapper, 'form-error').exists()).toBe(false)
    expect(find(wrapper, 'queued').text()).toBe('Saved to the outbox. It will be sent when you are back online.')
    expect(useOutboxStore().items[0].payload.thought).toBe('Offline.')
    await type(wrapper, 'Next.')
    expect(find(wrapper, 'queued').exists()).toBe(false)
  })

  it('shows the queued notice after a multi run queued rows', async () => {
    const wrapper = await mountComposer()
    toggle(wrapper, 'mode').vm.$emit('update:modelValue', 'multi')
    await flushPromises()
    wrapper.findComponent(MultiStakeEditor).vm.$emit('done', { staked: [{ id: 4 }], queued: 2, failed: null })
    await flushPromises()
    expect(wrapper.emitted('staked')).toEqual([[{ id: 4 }]])
    expect(wrapper.emitted('queued')).toHaveLength(1)
    expect(find(wrapper, 'queued').exists()).toBe(true)
  })

  it('shows a form error and stays put when the node fails', async () => {
    const wrapper = await mountComposer()
    server.use(...rhizome({ 'POST /api/fourthought/stake': () => HttpResponse.json({ error: 'boom' }, { status: 500 }) }))
    await type(wrapper, 'Server.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'form-error').text()).toBe('boom'))
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(wrapper.emitted('queued')).toBeUndefined()
  })

  it('stays quiet for a stake that was not made', async () => {
    const wrapper = await mountComposer()
    vi.spyOn(useComposerStore(), 'stakeOne').mockRejectedValue(new Error('broken'))
    await type(wrapper, 'Broken.')
    await find(wrapper, 'stake').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(wrapper.emitted('queued')).toBeUndefined()
  })

  it('applies a suggestion', async () => {
    const wrapper = await mountComposer()
    expect(disabled(find(wrapper, 'suggest'))).toBe(true)
    await type(wrapper, 'Rain helps crops.')
    await find(wrapper, 'suggest').trigger('click')
    await vi.waitFor(() => expect(useComposerStore().draft.iris_assessment_receipt).toBe('receipt-1'))
  })

  it('shows and clears the reply target', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    composer.setReplyTarget({ id: 1, thought: 'The river is rising.' })
    await flushPromises()
    expect(find(wrapper, 'reply-target').text()).toContain('The river is rising.')
    composer.setReplyTarget({ id: 9 })
    await flushPromises()
    expect(find(wrapper, 'reply-target').text()).toContain('#9')
    await find(wrapper, 'clear-reply').trigger('click')
    expect(composer.draft.reply_to).toBeNull()
    expect(find(wrapper, 'reply-target').exists()).toBe(false)
  })

  it('switches to the multi editor and emits each entry of a complete run', async () => {
    const wrapper = await mountComposer()
    toggle(wrapper, 'mode').vm.$emit('update:modelValue', 'multi')
    await flushPromises()
    const editor = wrapper.findComponent(MultiStakeEditor)
    expect(editor.exists()).toBe(true)
    expect(find(wrapper, 'thought').exists()).toBe(false)
    editor.vm.$emit('done', { staked: [{ id: 6 }], failed: { key: 1 } })
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(useComposerStore().mode).toBe('multi')
    editor.vm.$emit('done', { staked: [{ id: 4 }, { id: 5 }], failed: null })
    expect(wrapper.emitted('staked')).toEqual([[{ id: 4 }], [{ id: 5 }]])
    expect(useComposerStore().mode).toBe('single')
  })

  it('reports a real multi run before returning to single mode', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    toggle(wrapper, 'mode').vm.$emit('update:modelValue', 'multi')
    composer.addRow()
    composer.updateRow(composer.multi[0].key, { thought: 'One.' })
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
    expect(wrapper.emitted('staked')[0][0]).toMatchObject({ thought: 'One.' })
    expect(composer.mode).toBe('single')
  })

  it('hides the domain and the mode switch when compact', async () => {
    const wrapper = await mountComposer({ compact: true })
    useComposerStore().mode = 'multi'
    await flushPromises()
    expect(find(wrapper, 'domain-mode').exists()).toBe(false)
    expect(find(wrapper, 'domain').exists()).toBe(false)
    expect(toggle(wrapper, 'mode')).toBeUndefined()
    expect(wrapper.findComponent(MultiStakeEditor).exists()).toBe(false)
    expect(wrapper.findComponent(ReferencePicker).exists()).toBe(true)
  })

  describe('reset', () => {
    const btn = (wrapper, name) => wrapper.findAllComponents(QBtn).find((c) => c.attributes('data-test') === name)
    const confirmOpen = (wrapper) => wrapper.findComponent(ComposerReset).findComponent(QDialog).props('modelValue')

    async function mountWithStoredDraft (fields, props) {
      rhizome.signIn('alice')
      await useSessionStore().init()
      await getKV().set(KEYS.draft, { speakerId: 'spk-alice', nodeUrl: NODE, thought: '', ...fields })
      const wrapper = mount(ThoughtComposer, { props, attachTo: document.body, global: { plugins: plugins() } })
      await flushPromises()
      return wrapper
    }

    afterEach(() => document.body.querySelectorAll('[data-test="reset-confirm"]').forEach((el) => el.remove()))

    it('sits left of Suggest as a flat Reset button', async () => {
      const wrapper = await mountComposer()
      const names = wrapper.findAll('.thought-composer__actions > .q-btn').map((b) => b.attributes('data-test'))
      expect(names).toEqual(['reset', 'suggest', 'stake'])
      const reset = find(wrapper, 'reset')
      expect(reset.classes()).toContain('q-btn--flat')
      expect(reset.text()).toContain('Reset')
      expect(wrapper.findComponent(ComposerReset).findComponent(QBtn).props('icon')).toBe('reset')
      expect(ICONS.reset).toBe('mdi-restore')
    })

    it('clears straight away when only settings-like fields changed', async () => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      composer.update({ type: 'prediction', tier: 'global', domain: 'health' })
      composer.update({ thought: '  ' })
      await flushPromises()
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(false)
      expect(composer.draft).toMatchObject({ thought: '', type: 'statement', tier: 'local', domain: 'cognicism' })
    })

    it.each([
      ['thought text', (c) => c.update({ thought: 'Draft.' })],
      ['a reference', (c) => c.addReference({ id: 1 })],
      ['a reply target', (c) => c.setReplyTarget({ id: 1, thought: 'Parent.' })],
      ['multi rows', (c) => c.addRow()],
      ['a moved verity', (c) => c.update({ verity: 0.6 })],
      ['a moved valence', (c) => c.update({ valence: -0.1 })]
    ])('asks first when the draft has %s; Cancel keeps it', async (_, change) => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      change(composer)
      await flushPromises()
      const before = JSON.parse(JSON.stringify({ draft: composer.draft, multi: composer.multi }))
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(true)
      await btn(wrapper, 'reset-cancel').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(false)
      expect(JSON.parse(JSON.stringify({ draft: composer.draft, multi: composer.multi }))).toEqual(before)
    })

    it('keeps the draft when the confirmation is dismissed', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'Draft.')
      await find(wrapper, 'reset').trigger('click')
      wrapper.findComponent(ComposerReset).findComponent(QDialog).vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(false)
      expect(useComposerStore().draft.thought).toBe('Draft.')
    })

    it('Discard clears the draft and removes the stored copy', async () => {
      const wrapper = await mountWithStoredDraft({ thought: 'Stored.', verity: 0.9 })
      const composer = useComposerStore()
      await vi.waitFor(() => expect(composer.draft.thought).toBe('Stored.'))
      await find(wrapper, 'reset').trigger('click')
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="reset-confirm"]')).not.toBeNull())
      const card = document.body.querySelector('[data-test="reset-confirm"]')
      expect(card.textContent).toContain('Discard this draft?')
      const discard = btn(wrapper, 'reset-discard')
      expect(discard.classes()).toContain('text-negative')
      expect(btn(wrapper, 'reset-cancel').text()).toBe('Cancel')
      await discard.trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(false)
      expect(composer.draft.thought).toBe('')
      expect(composer.draft.verity).toBe(0.5)
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
      wrapper.unmount()
    })

    it('disables Discard while staking', async () => {
      const wrapper = await mountComposer()
      let release
      server.use(...rhizome({
        'POST /api/fourthought/stake': () => new Promise((resolve) => {
          release = () => resolve(HttpResponse.json({ id: 99, thought: 'Slow.' }))
        })
      }))
      await type(wrapper, 'Slow.')
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(btn(wrapper, 'reset-discard').props('disable')).toBe(false)
      const staking = useComposerStore().stakeOne()
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      await flushPromises()
      expect(btn(wrapper, 'reset-discard').props('disable')).toBe(true)
      release()
      await staking
    })

    it('sits left of Stake all in the multi editor', async () => {
      const wrapper = await mountComposer()
      useComposerStore().mode = 'multi'
      await flushPromises()
      const names = wrapper.findAll('.multi-stake-editor__actions > .q-btn').map((b) => b.attributes('data-test'))
      expect(names).toEqual(['reset', 'stake-all'])
    })

    it('Discard in multi mode empties the rows and returns to single mode', async () => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      await composer.distill('One. Two.')
      await flushPromises()
      expect(composer.multi).toHaveLength(2)
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(true)
      await btn(wrapper, 'reset-discard').trigger('click')
      await flushPromises()
      expect(composer.multi).toEqual([])
      expect(composer.mode).toBe('single')
      expect(wrapper.findComponent(MultiStakeEditor).exists()).toBe(false)
    })

    it('leaves the distill text empty', async () => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      composer.mode = 'multi'
      await flushPromises()
      await find(wrapper, 'distill-input').setValue('Pasted text.')
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(composer.mode).toBe('single')
      composer.mode = 'multi'
      await flushPromises()
      expect(find(wrapper, 'distill-input').element.value).toBe('')
    })

    it('is disabled while staking', async () => {
      const wrapper = await mountComposer()
      let release
      server.use(...rhizome({
        'POST /api/fourthought/stake': () => new Promise((resolve) => {
          release = () => resolve(HttpResponse.json({ id: 99, thought: 'Slow.' }))
        })
      }))
      await type(wrapper, 'Slow.')
      expect(disabled(find(wrapper, 'reset'))).toBe(false)
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      expect(disabled(find(wrapper, 'reset'))).toBe(true)
      release()
      await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
      expect(disabled(find(wrapper, 'reset'))).toBe(false)
    })
  })
})

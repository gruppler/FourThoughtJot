import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtn, QBtnToggle, QDialog, QMenu, QSelect, QSlider, QTooltip } from 'quasar'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'
import ReferencePicker from 'src/components/ReferencePicker.vue'
import ComposerReset from 'src/components/ComposerReset.vue'
import ICONS from 'src/icons.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { mdiRestore } from '@quasar/extras/mdi-v7'

installQuasarPlugin()

// Most tests here stake or vote directly; the confirmation has its own tests.
beforeEach(() => { useSettingsStore().confirmStakes = false })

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

/** Writes `text` and splits it into thoughts at its sentence ends. */
function writeThoughts (text) {
  const composer = useComposerStore()
  composer.update({ thought: text })
  composer.splitDraft()
}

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

  it('lists references just under the reply target, above the thought', async () => {
    const wrapper = await mountComposer()
    useComposerStore().setReplyTarget({ id: 1, thought: 'The river is rising.', tier: 'local' })
    await flushPromises()
    const html = wrapper.html()
    const at = (name) => html.indexOf(`data-test="${name}"`)
    expect(at('reply-target')).toBeGreaterThan(-1)
    expect(at('reply-target')).toBeLessThan(at('reference-picker-open'))
    expect(at('reference-picker-open')).toBeLessThan(at('thought'))
  })

  it('edges the reply target in its type colour and names its speaker', async () => {
    const wrapper = await mountComposer()
    useComposerStore().setReplyTarget({ id: 2, thought: 'It rose a metre overnight.', type: 'reflection', username: 'Alice' })
    await flushPromises()
    const target = find(wrapper, 'reply-target')
    expect(target.attributes('style')).toContain('border-left-color: #039be5')
    expect(target.text()).toContain('Replying to Alice')
    expect(target.text()).toContain('It rose a metre overnight.')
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
    for (const name of ['type', 'tier']) {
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
    expect(find(wrapper, 'reference-picker-open').classes()).toContain(`text-${type}-ink`)
    await find(wrapper, 'reference-picker-open').trigger('click')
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

  it('turns off tiers wider than a reply\'s parent, and says why', async () => {
    const wrapper = await mountComposer()
    expect(find(wrapper, 'tier-limit').exists()).toBe(false)
    useComposerStore().setReplyTarget({ id: 1, thought: 'Parent', tier: 'local' })
    await flushPromises()
    expect(toggle(wrapper, 'tier').props('options').map((o) => [o.value, Boolean(o.disable)])).toEqual([
      ['private', false], ['local', false], ['global', true]
    ])
    expect(find(wrapper, 'tier-limit').text()).toBe("A reply can't be more visible than its thought.")
  })

  it('shows the domain as General and keeps sending cognicism', async () => {
    const wrapper = await mountComposer()
    const domain = wrapper.findComponent(QSelect)
    expect(domain.props('modelValue')).toBe('cognicism')
    expect(domain.props('options')[0]).toEqual({ value: 'cognicism', label: 'General' })
    expect(domain.text()).toContain('General')
  })

  it('puts the domain and the tier side by side, above the thoughts', async () => {
    const wrapper = await mountComposer()
    const row = find(wrapper, 'shared')
    expect(row.find('[data-test="domain"]').exists()).toBe(true)
    expect(row.find('[data-test="tier"]').exists()).toBe(true)
    const html = wrapper.html()
    expect(html.indexOf('data-test="shared"')).toBeLessThan(html.indexOf('data-test="type"'))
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

  describe('asking before staking', () => {
    beforeEach(() => { useSettingsStore().confirmStakes = true })
    const dialog = () => document.body.querySelector('[data-test="confirm-stake"]')
    const click = (name) => document.body.querySelector(`[data-test="${name}"]`).click()

    it('stakes only once confirmed, showing the thought', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'The dam held.')
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(dialog()).not.toBeNull())
      expect(dialog().textContent).toContain('Stake this thought?')
      expect([...document.body.querySelectorAll('[data-test="confirm-stake-thought"]')].map((e) => e.textContent.trim())).toEqual(['The dam held.'])
      // The whole thought, unclamped.
      expect(document.body.querySelector('[data-test="confirm-stake-thought"] .thought-strip__text--full')).not.toBeNull()
      click('confirm-stake-cancel')
      await vi.waitFor(() => expect(dialog()).toBeNull())
      expect(wrapper.emitted('staked')).toBeUndefined()

      await wrapper.find('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
      await vi.waitFor(() => expect(dialog()).not.toBeNull())
      click('confirm-stake-ok')
      await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
      expect(useSettingsStore().confirmStakes).toBe(true)
      wrapper.unmount()
    })

    it('lists every thought for Stake all', async () => {
      const wrapper = await mountComposer()
      writeThoughts('One. Two.')
      await flushPromises()
      await find(wrapper, 'stake-all').trigger('click')
      await vi.waitFor(() => expect(dialog()).not.toBeNull())
      expect(dialog().textContent).toContain('Stake these 2 thoughts?')
      expect(document.body.querySelectorAll('[data-test="confirm-stake-thought"]')).toHaveLength(2)
      click('confirm-stake-ok')
      await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(2))
      wrapper.unmount()
    })

    it('stops asking after Don\'t ask again', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'The dam held.')
      await find(wrapper, 'stake').trigger('click')
      await vi.waitFor(() => expect(dialog()).not.toBeNull())
      click('confirm-stake-quiet')
      await flushPromises()
      click('confirm-stake-ok')
      await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(1))
      expect(useSettingsStore().confirmStakes).toBe(false)
      expect((await getKV().get(KEYS.settings)).confirmStakes).toBe(false)
      wrapper.unmount()
    })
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

  it('explains why staking is disabled with several thoughts too', async () => {
    const wrapper = await mountComposer({}, 'reader')
    writeThoughts('One. Two.')
    await flushPromises()
    expect(disabled(find(wrapper, 'stake-all'))).toBe(true)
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

  it('shows the queued notice after staking several queued some', async () => {
    const wrapper = await mountComposer()
    vi.spyOn(useComposerStore(), 'stakeAll').mockResolvedValue({ staked: [{ id: 4 }], queued: 2, failed: null })
    writeThoughts('One. Two. Three.')
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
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

  describe('several thoughts', () => {
    const others = (wrapper) => wrapper.findAll('[data-test="other-thought"]')

    it('offers to Split text of several sentences, and Distill where Iris may read it', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'One sentence, with a clause.')
      expect(find(wrapper, 'split-hint').exists()).toBe(false)
      await type(wrapper, 'The river rose. Will it flood?')
      expect(find(wrapper, 'split-hint').text()).toContain('2 sentences')
      expect(find(wrapper, 'distill').exists()).toBe(true)
      await find(wrapper, 'split').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'thought').element.value).toBe('The river rose.')
      expect(others(wrapper).map((o) => o.text())).toEqual([expect.stringContaining('Will it flood?')])
      expect(find(wrapper, 'split-hint').exists()).toBe(false)
    })

    it('distills through Iris in place of the draft', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'The river rose. Will it flood?')
      await find(wrapper, 'distill').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'thought').element.value).toBe('The river rose.')
      expect(others(wrapper)).toHaveLength(1)
    })

    it('has no Distill without a model the account may use', async () => {
      const wrapper = await mountComposer({}, 'reader')
      useComposerStore().update({ thought: 'One. Two.' })
      await flushPromises()
      expect(find(wrapper, 'split').exists()).toBe(true)
      expect(find(wrapper, 'distill').exists()).toBe(false)
    })

    it('adds a thought, frames the one being edited and opens another on a click', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'First.')
      expect(wrapper.find('.thought-composer__thought--framed').exists()).toBe(false)
      await find(wrapper, 'add-thought').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'thought').element.value).toBe('')
      expect(wrapper.find('[data-active] .text-caption').text()).toBe('Thought 2 of 2')
      expect(wrapper.find('.thought-composer__thought--framed').exists()).toBe(true)
      expect(others(wrapper).map((o) => o.text())).toEqual([expect.stringContaining('First.')])
      await others(wrapper)[0].trigger('click')
      await flushPromises()
      expect(find(wrapper, 'thought').element.value).toBe('First.')
      expect(others(wrapper)[0].text()).toContain('Empty thought')
    })

    it('stakes them all with Stake all and Ctrl+Enter, and reports each', async () => {
      const wrapper = await mountComposer()
      writeThoughts('One. Two.')
      await flushPromises()
      expect(find(wrapper, 'stake').exists()).toBe(false)
      expect(find(wrapper, 'stake-all').text()).toBe('Stake all (2)')
      await find(wrapper, 'stake-all').trigger('click')
      await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(2))
      expect(wrapper.emitted('staked').map(([e]) => e.thought)).toEqual(['One.', 'Two.'])
      writeThoughts('Three. Four.')
      await flushPromises()
      await find(wrapper, 'thought').trigger('keydown', { key: 'Enter', ctrlKey: true })
      await vi.waitFor(() => expect(wrapper.emitted('staked')).toHaveLength(4))
    })

    it('keeps Stake all off while a thought is empty', async () => {
      const wrapper = await mountComposer()
      await type(wrapper, 'One.')
      await find(wrapper, 'add-thought').trigger('click')
      await flushPromises()
      expect(disabled(find(wrapper, 'stake-all'))).toBe(true)
    })

    it('asks before removing a thought with text; an empty one goes at once', async () => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      writeThoughts('One. Two.')
      composer.addThought()
      await flushPromises()
      // The new, empty draft goes without asking.
      await wrapper.find('[data-active] [data-test="remove-thought"]').trigger('click')
      await flushPromises()
      expect(composer.thoughtCount).toBe(2)
      const removeOther = () => others(wrapper)[0].find('[data-test="remove-thought"]').trigger('click')
      await removeOther()
      expect(find(wrapper, 'confirm-remove').exists()).toBe(true)
      await find(wrapper, 'confirm-remove-no').trigger('click')
      expect(composer.thoughtCount).toBe(2)
      await removeOther()
      await find(wrapper, 'confirm-remove-yes').trigger('click')
      await flushPromises()
      expect(composer.thoughtCount).toBe(1)
      expect(find(wrapper, 'remove-thought').exists()).toBe(false)
    })
  })

  it('shows the shared domain and the tiers as icons when compact', async () => {
    const wrapper = await mountComposer({ compact: true })
    expect(find(wrapper, 'domain').exists()).toBe(true)
    expect(toggle(wrapper, 'tier').props('options').map((o) => [o.label, o.icon, o.attrs['aria-label']])).toEqual([
      [undefined, 'private', 'Private'], [undefined, 'local', 'Local'], [undefined, 'global', 'Global']
    ])
    expect(wrapper.findComponent(ReferencePicker).exists()).toBe(true)
    expect(find(wrapper, 'add-thought').exists()).toBe(true)
  })

  it('leaves out the domain, the tier and the reply target under a card, which shows them', async () => {
    const wrapper = await mountComposer({ inline: true })
    useComposerStore().setReplyTarget({ id: 1, thought: 'The river is rising.', tier: 'local', domain: 'health' })
    await flushPromises()
    for (const name of ['domain', 'tier', 'tier-limit', 'reply-target']) expect(find(wrapper, name).exists(), name).toBe(false)
    expect(find(wrapper, 'thought').exists()).toBe(true)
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
      const names = wrapper.findAll('.thought-composer__actions > .q-btn, .thought-composer__actions > .q-btn-group > .q-btn').map((b) => b.attributes('data-test'))
      expect(names).toEqual(['reset', 'suggest', 'stake', 'stake-mode'])
      const reset = find(wrapper, 'reset')
      expect(reset.classes()).toContain('q-btn--flat')
      expect(reset.text()).toContain('Reset')
      expect(wrapper.findComponent(ComposerReset).findComponent(QBtn).props('icon')).toBe('reset')
      expect(ICONS.reset).toBe(mdiRestore)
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
      ['another thought', (c) => c.addThought()],
      ['a moved verity', (c) => c.update({ verity: 0.6 })],
      ['a moved valence', (c) => c.update({ valence: -0.1 })]
    ])('asks first when the draft has %s; Cancel keeps it', async (_, change) => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      change(composer)
      await flushPromises()
      const before = JSON.parse(JSON.stringify({ draft: composer.draft, others: composer.others }))
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(true)
      await btn(wrapper, 'reset-cancel').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(false)
      expect(JSON.parse(JSON.stringify({ draft: composer.draft, others: composer.others }))).toEqual(before)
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

    it('sits left of Stake all with several thoughts', async () => {
      const wrapper = await mountComposer()
      writeThoughts('One. Two.')
      await flushPromises()
      const names = wrapper.findAll('.thought-composer__actions > .q-btn').map((b) => b.attributes('data-test'))
      expect(names).toEqual(['reset', 'suggest', 'stake-all'])
    })

    it('Discard empties every thought', async () => {
      const wrapper = await mountComposer()
      const composer = useComposerStore()
      writeThoughts('One. Two.')
      await flushPromises()
      await find(wrapper, 'reset').trigger('click')
      await flushPromises()
      expect(confirmOpen(wrapper)).toBe(true)
      await btn(wrapper, 'reset-discard').trigger('click')
      await flushPromises()
      expect(composer.others).toEqual([])
      expect(composer.draft.thought).toBe('')
      expect(wrapper.findAll('[data-test="composer-thought"]')).toHaveLength(1)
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

describe('ThoughtComposer Iris review', () => {
  const stakes = []
  beforeEach(async () => {
    localStorage.setItem('fourthought-iris-review', '1')
    stakes.length = 0
    const { server } = await import('../msw/server.js')
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/api/fourthought/stake') stakes.push(await request.clone().json())
    })
  })
  const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)

  async function reviewed (wrapper, thought = 'The river is rising.') {
    await find(wrapper, 'thought').setValue(thought)
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(inBody('review')).not.toBeNull())
  }

  it('reviews by default, as Rhizome does, and offers Stake directly from the caret', async () => {
    const wrapper = await mountComposer({}, 'alice')
    expect(find(wrapper, 'stake').text()).toBe('Review')
    expect(find(wrapper, 'stake-mode').exists()).toBe(true)
  })

  it('shows Iris\'s labels and reason, then stakes the labels shown with her receipt', async () => {
    const wrapper = await mountComposer({}, 'alice')
    await reviewed(wrapper)
    expect(stakes).toEqual([])
    expect(inBody('review').textContent).toContain('It asserts a claim.')
    // The whole thought, unclamped.
    expect(inBody('review').querySelector('.thought-strip__text--full')?.textContent.trim()).toBe('The river is rising.')
    inBody('review-commit').click()
    await vi.waitFor(() => expect(stakes).toHaveLength(1))
    expect(stakes[0]).toMatchObject({ thought: 'The river is rising.', verity: 0.7, valence: 0.2, iris_assessment_receipt: 'receipt-1' })
  })

  it('stakes the speaker\'s own labels with Use mine, still sending the receipt', async () => {
    const wrapper = await mountComposer({}, 'alice')
    useComposerStore().update({ verity: 0.1, valence: -0.5 })
    await reviewed(wrapper)
    wrapper.findComponent({ name: 'ReviewDialog' }).findComponent('[data-test="review-side"]').vm.$emit('update:modelValue', 'mine')
    await flushPromises()
    inBody('review-commit').click()
    await vi.waitFor(() => expect(stakes).toHaveLength(1))
    expect(stakes[0]).toMatchObject({ verity: 0.1, valence: -0.5, iris_assessment_receipt: 'receipt-1' })
  })

  it('stakes nothing and says why when Iris cannot classify', async () => {
    const { server } = await import('../msw/server.js')
    const { http, HttpResponse } = await import('msw')
    const { NODE } = await import('../msw/server.js')
    server.use(http.post(`${NODE}/api/fourthought/suggest`, () => HttpResponse.json({ error: 'Ollama is not reachable' }, { status: 400 })))
    const wrapper = await mountComposer({}, 'alice')
    await find(wrapper, 'thought').setValue('The river is rising.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'form-error').text()).toBe('Iris classification failed: Ollama is not reachable. Nothing was staked. Retry when Iris is available.'))
    expect(stakes).toEqual([])
  })

  it('remembers Stake directly from the caret, and stakes at once', async () => {
    const wrapper = await mountComposer({}, 'alice')
    await find(wrapper, 'thought').setValue('The river is rising.')
    await find(wrapper, 'stake-mode').trigger('click')
    await vi.waitFor(() => expect(inBody('stake-mode-switch')?.textContent.trim()).toBe('Stake directly'))
    inBody('stake-mode-switch').click()
    await vi.waitFor(() => expect(stakes).toHaveLength(1))
    expect(localStorage.getItem('fourthought-iris-review')).toBe('0')
    expect(stakes[0].iris_assessment_receipt ?? null).toBeNull()
  })

  it('offers no review without models, or for a private thought outside models may not see', async () => {
    const reader = await mountComposer({}, 'reader')
    expect(find(reader, 'stake-mode').exists()).toBe(false)
    expect(find(reader, 'stake').text()).toBe('Stake')
    reader.unmount()
    const alice = rhizome.state.accounts.find((a) => a.account.login_name === 'alice')
    alice.access.use_local_models = false
    const wrapper = await mountComposer({}, 'alice')
    useComposerStore().update({ tier: 'private' })
    await flushPromises()
    expect(find(wrapper, 'stake').text()).toBe('Stake')
  })
})

describe('ThoughtComposer mentions', () => {
  beforeEach(() => {
    rhizome.state.features = ['mentions']
    rhizome.state.accessibleSpeakers = {
      nodes: [{ node_id: 'peer-1', name: 'Peer One', available: true }],
      speakers: [
        { source_node_id: 'peer-1', source_id: 'src-carol', username: 'carol', local_username: 'Carol', node_name: 'Peer One' },
        { source_node_id: 'rhizome:home', source_id: 'spk-bob', username: 'Bob' },
        { source_node_id: 'peer-1', source_id: 'src-cass', username: 'Cass' }
      ]
    }
  })

  const field = (wrapper) => find(wrapper, 'thought').element
  async function typeAt (wrapper, text) {
    await type(wrapper, text)
    field(wrapper).setSelectionRange(text.length, text.length)
    await find(wrapper, 'thought').trigger('keyup', { key: 'a' })
    await flushPromises()
  }
  const menuOpen = (wrapper) => wrapper.findAllComponents(QMenu).some((m) => m.props('modelValue'))
  const options = () => [...document.querySelectorAll('[data-test="mention-option"]')]
    .map((el) => [...el.querySelectorAll('.q-item__label')].map((label) => label.textContent.trim()).join(' · '))

  it('offers matching speakers of this node first, then peers, and puts the chosen one in', async () => {
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Agree with @c')
    expect(options()).toEqual(['@Carol · Peer One', '@Cass · Peer One'])
    await find(wrapper, 'thought').trigger('keydown', { key: 'ArrowDown' })
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const composer = useComposerStore()
    expect(composer.draft.thought).toBe('Agree with @Cass ')
    expect(composer.draft.mentions).toEqual([{ node_id: 'peer-1', speaker_id: 'src-cass', name: 'Cass' }])
    expect(menuOpen(wrapper)).toBe(false)

    await typeAt(wrapper, 'Agree with @Cass and @')
    expect(options()[0]).toBe('@Bob')
    document.querySelector('[data-test="mention-option"]').click()
    await flushPromises()
    expect(composer.draft.thought).toBe('Agree with @Cass and @Bob ')
    expect(composer.draft.mentions.map((m) => m.name)).toEqual(['Cass', 'Bob'])
  })

  it('sends the mentions with the stake, dropping a name taken out of the text', async () => {
    const wrapper = await mountComposer()
    const composer = useComposerStore()
    composer.addMention({ node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }, 'Ask @Carol now.')
    composer.addMention({ node_id: 'rhizome:home', speaker_id: 'spk-bob', name: 'Bob' }, 'Ask @Carol and @Bob now.')
    await type(wrapper, 'Ask @Carol now.')
    composer.irisReview = false
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'Ask @Carol now.', mentions: [{ node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }] })
  })

  it('closes on Escape, leaving the text', async () => {
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Hi @')
    expect(menuOpen(wrapper)).toBe(true)
    await find(wrapper, 'thought').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(menuOpen(wrapper)).toBe(false)
    expect(useComposerStore().draft.thought).toBe('Hi @')
  })

  it('offers nothing where the node takes no mentions', async () => {
    rhizome.state.features = []
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Hi @')
    expect(menuOpen(wrapper)).toBe(false)
  })
})

/** The text of the tooltip inside `el`, once shown. */
async function tooltip (el) {
  el.findComponent(QTooltip).vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  const text = document.body.querySelector('.q-tooltip').textContent.trim()
  el.findComponent(QTooltip).vm.hide()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).toBeNull())
  return text
}

describe('ThoughtComposer tooltips and keys', () => {
  const others = (wrapper) => wrapper.findAll('[data-test="other-thought"]')

  it('explains Stake, or Review where Iris reviews first, in a tooltip', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'The dam held.')
    expect(await tooltip(find(wrapper, 'stake'))).toBe('Post this thought immediately')
    useComposerStore().setIrisReview(true)
    await flushPromises()
    expect(find(wrapper, 'stake').text()).toBe('Review')
    expect(await tooltip(find(wrapper, 'stake'))).toBe('Ask Iris to suggest labels, then confirm before posting')
    wrapper.unmount()
  })

  it('explains Distill and the drag handle in tooltips', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'The river rose. Will it flood?')
    expect(await tooltip(find(wrapper, 'distill'))).toBe('Ask Iris to rewrite this as separate, self-contained thoughts')
    await find(wrapper, 'split').trigger('click')
    await flushPromises()
    const handle = find(wrapper, 'drag-thought')
    expect(handle.attributes('aria-label')).toBe('Drag to reorder')
    expect(await tooltip(handle)).toBe('Drag to reorder')
    wrapper.unmount()
  })

  it.each(['Enter', ' '])('opens another thought on %j', async (key) => {
    const wrapper = await mountComposer()
    writeThoughts('One. Two.')
    await flushPromises()
    expect(find(wrapper, 'thought').element.value).toBe('One.')
    const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true })
    others(wrapper)[0].element.dispatchEvent(event)
    await flushPromises()
    expect(event.defaultPrevented).toBe(true)
    expect(find(wrapper, 'thought').element.value).toBe('Two.')
    wrapper.unmount()
  })

  it('leaves a key pressed on a thought\'s Remove button to that button', async () => {
    const wrapper = await mountComposer()
    writeThoughts('One. Two.')
    await flushPromises()
    await others(wrapper)[0].find('[data-test="remove-thought"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(find(wrapper, 'thought').element.value).toBe('One.')
    wrapper.unmount()
  })

  it('does not stake all on Ctrl+Enter while a thought is empty', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'One.')
    await find(wrapper, 'add-thought').trigger('click')
    await flushPromises()
    await find(wrapper, 'thought').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(document.body.querySelector('[data-test="confirm-stake"]')).toBeNull()
    wrapper.unmount()
  })
})

describe('ThoughtComposer reordering', () => {
  const sortableOf = (el) => el[Object.keys(el).find((k) => k.startsWith('Sortable'))]
  const order = (wrapper) => wrapper.findAll('[data-test="composer-thought"]').map((el) => el.attributes('data-active') ? find(wrapper, 'thought').element.value : el.text().match(/(One|Two|Three)\./)?.[0])

  /** Does what Sortable does on a drop: moves the element, then reports the move. */
  function drop (wrapper, oldIndex, newIndex) {
    const from = wrapper.find('.thought-composer__thoughts').element
    const item = from.children[oldIndex]
    from.insertBefore(item, from.children[newIndex + (newIndex > oldIndex ? 1 : 0)] ?? null)
    sortableOf(from).options.onUpdate({ from, to: from, item, oldIndex, newIndex, oldDraggableIndex: oldIndex, newDraggableIndex: newIndex })
  }

  it('moves a thought dropped further down, and Vue redraws the list', async () => {
    const wrapper = await mountComposer()
    writeThoughts('One. Two. Three.')
    await flushPromises()
    expect(order(wrapper)).toEqual(['One.', 'Two.', 'Three.'])
    drop(wrapper, 0, 2)
    await flushPromises()
    expect(order(wrapper)).toEqual(['Two.', 'Three.', 'One.'])
    expect(find(wrapper, 'thought').element.value).toBe('One.')
    wrapper.unmount()
  })

  it('moves the last thought up to the top', async () => {
    const wrapper = await mountComposer()
    writeThoughts('One. Two. Three.')
    await flushPromises()
    drop(wrapper, 2, 0)
    await flushPromises()
    expect(order(wrapper)).toEqual(['Three.', 'One.', 'Two.'])
    wrapper.unmount()
  })
})

describe('ThoughtComposer review offer', () => {
  const alice = () => rhizome.state.accounts.find((a) => a.account.login_name === 'alice')

  it('offers review of a private thought where local models may read it', async () => {
    const wrapper = await mountComposer()
    useComposerStore().update({ tier: 'private' })
    await flushPromises()
    expect(find(wrapper, 'stake-mode').exists()).toBe(true)
    wrapper.unmount()
  })

  it('offers review of a private thought where outside models may read it', async () => {
    alice().access.use_local_models = false
    alice().allowExternal = true
    const wrapper = await mountComposer()
    useComposerStore().update({ tier: 'private' })
    await flushPromises()
    expect(find(wrapper, 'stake-mode').exists()).toBe(true)
    wrapper.unmount()
  })

  it('offers no review before the account is known', async () => {
    await useSessionStore().init()
    const wrapper = mount(ThoughtComposer, { global: { plugins: plugins() } })
    await flushPromises()
    expect(find(wrapper, 'stake-mode').exists()).toBe(false)
    expect(find(wrapper, 'stake').text()).toBe('Stake')
    wrapper.unmount()
  })
})

describe('ThoughtComposer Iris review, further', () => {
  const stakes = []
  beforeEach(() => {
    localStorage.setItem('fourthought-iris-review', '1')
    stakes.length = 0
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/api/fourthought/stake') stakes.push(await request.clone().json())
    })
  })
  const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)

  it('stakes without a receipt where Iris gave none', async () => {
    delete rhizome.state.suggestion.iris_assessment_receipt
    const wrapper = await mountComposer()
    await type(wrapper, 'The river is rising.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(inBody('review')).not.toBeNull())
    inBody('review-commit').click()
    await vi.waitFor(() => expect(stakes).toHaveLength(1))
    expect(stakes[0].iris_assessment_receipt ?? null).toBeNull()
    expect(useComposerStore().draft.iris_assessment_receipt ?? null).toBeNull()
    wrapper.unmount()
  })

  it('drops a review of a thought changed while Iris read it', async () => {
    let answer
    server.use(...rhizome({ 'POST /api/fourthought/suggest': () => new Promise((resolve) => { answer = resolve }) }))
    const wrapper = await mountComposer()
    await type(wrapper, 'The river is rising.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    await type(wrapper, 'The river is rising fast.')
    answer(HttpResponse.json({ ...rhizome.state.suggestion }))
    await vi.waitFor(() => expect(useComposerStore().reviewing).toBe(false))
    await flushPromises()
    expect(inBody('review')).toBeNull()
    expect(stakes).toEqual([])
    wrapper.unmount()
  })

  it('closes a review left open by a reload, having nothing to show', async () => {
    const router = memoryRouter([{ path: '/', component: { render: () => null } }])
    await router.push('/#review')
    rhizome.signIn('alice')
    await useSessionStore().init()
    const wrapper = mount(ThoughtComposer, { global: { plugins: plugins(router) } })
    await vi.waitFor(() => expect(router.currentRoute.value.hash).toBe(''))
    expect(inBody('review')).toBeNull()
    wrapper.unmount()
  })
})

describe('ThoughtComposer asking before staking, after the session ends', () => {
  beforeEach(() => { useSettingsStore().confirmStakes = true })
  const dialog = () => document.body.querySelector('[data-test="confirm-stake"]')

  it('stakes nothing confirmed once the account may no longer stake', async () => {
    const wrapper = await mountComposer()
    await type(wrapper, 'The dam held.')
    await find(wrapper, 'stake').trigger('click')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    useSessionStore().expire()
    await flushPromises()
    wrapper.findComponent({ name: 'ConfirmStake' }).vm.$emit('confirm')
    await flushPromises()
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(rhizome.state.entries.some((e) => e.thought === 'The dam held.')).toBe(false)
    wrapper.unmount()
  })

  it('stakes none of several confirmed once the account may no longer stake', async () => {
    const wrapper = await mountComposer()
    writeThoughts('One. Two.')
    await flushPromises()
    await find(wrapper, 'stake-all').trigger('click')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    useSessionStore().expire()
    await flushPromises()
    wrapper.findComponent({ name: 'ConfirmStake' }).vm.$emit('confirm')
    await flushPromises()
    expect(wrapper.emitted('staked')).toBeUndefined()
    expect(rhizome.state.entries.some((e) => e.thought === 'One.')).toBe(false)
    wrapper.unmount()
  })
})

describe('ThoughtComposer mention menu', () => {
  beforeEach(() => {
    rhizome.state.features = ['mentions']
  })

  const field = (wrapper) => find(wrapper, 'thought').element
  async function typeAt (wrapper, text) {
    await type(wrapper, text)
    field(wrapper).setSelectionRange(text.length, text.length)
    await find(wrapper, 'thought').trigger('keyup', { key: 'a' })
    await flushPromises()
  }
  const menu = (wrapper) => wrapper.findAllComponents(QMenu).find((m) => m.find('[data-test="mention-options"]').exists() || m.props('modelValue'))
  const menuOpen = (wrapper) => wrapper.findAllComponents(QMenu).some((m) => m.props('modelValue'))

  it('says when the speakers could not be loaded', async () => {
    server.use(...rhizome({ 'GET /api/fourthought/accessible-speakers': () => HttpResponse.json({ error: 'down' }, { status: 503 }) }))
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Hi @')
    await vi.waitFor(() => expect(document.querySelector('[data-test="mention-failed"]')?.textContent.trim()).toBe("Couldn't load speakers"))
    wrapper.unmount()
  })

  it('keeps the caret in the field when an option is pressed', async () => {
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Hi @c')
    await vi.waitFor(() => expect(document.querySelector('[data-test="mention-option"]')).not.toBeNull())
    const press = new MouseEvent('mousedown', { cancelable: true, bubbles: true })
    document.querySelector('[data-test="mention-option"]').dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    wrapper.unmount()
  })

  it('closes when its menu hides itself, and stays open while it shows', async () => {
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Hi @')
    expect(menuOpen(wrapper)).toBe(true)
    menu(wrapper).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(menuOpen(wrapper)).toBe(true)
    menu(wrapper).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(menuOpen(wrapper)).toBe(false)
    expect(useComposerStore().draft.thought).toBe('Hi @')
    wrapper.unmount()
  })

  it.each(['Escape', 'ArrowDown', 'ArrowUp', 'Enter', 'Tab'])('does not reopen when %s, a key of the menu, comes up', async (key) => {
    const wrapper = await mountComposer()
    await typeAt(wrapper, 'Hi @')
    await find(wrapper, 'thought').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(menuOpen(wrapper)).toBe(false)
    await find(wrapper, 'thought').trigger('keyup', { key })
    await flushPromises()
    expect(menuOpen(wrapper)).toBe(false)
    await find(wrapper, 'thought').trigger('keyup', { key: 'End' })
    await flushPromises()
    expect(menuOpen(wrapper)).toBe(true)
    wrapper.unmount()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtnToggle, QSelect } from 'quasar'
import { plugins, resetApp } from '../helpers/app.js'
import ReviewDialog from 'src/components/ReviewDialog.vue'
import ThoughtSliders from 'src/components/ThoughtSliders.vue'
import ThoughtStrip from 'src/components/ThoughtStrip.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)
afterEach(resetApp)

const MINE = { type: 'statement', verity: 0.9, valence: 0.2, domain: 'cognicism', tier: 'local' }
const IRIS = { type: 'prediction', verity: 0.6, valence: -0.1, domain: 'research', tier: 'global' }

async function mountReview (props = {}) {
  const wrapper = mount(ReviewDialog, {
    props: {
      modelValue: true,
      thought: 'The river will flood the town.',
      mine: MINE,
      iris: IRIS,
      'onUpdate:modelValue': (open) => wrapper.setProps({ modelValue: open }),
      ...props
    },
    attachTo: document.body,
    global: { plugins: plugins() }
  })
  await vi.waitFor(() => expect(inBody('review')).not.toBeNull())
  return wrapper
}

const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)
const toggle = (wrapper, name) => wrapper.findAllComponents(QBtnToggle).find((c) => c.vm.$attrs['data-test'] === name)
const select = (wrapper, name) => wrapper.findAllComponents(QSelect).find((c) => c.vm.$attrs['data-test'] === name)
/** The labels the dialog shows now, read from its controls. */
const shown = (wrapper) => ({
  type: toggle(wrapper, 'review-type').props('modelValue'),
  verity: wrapper.findComponent(ThoughtSliders).props('verity'),
  valence: wrapper.findComponent(ThoughtSliders).props('valence'),
  domain: select(wrapper, 'review-domain').props('modelValue'),
  tier: select(wrapper, 'review-tier').props('modelValue')
})
const commit = async (wrapper) => {
  inBody('review-commit').click()
  await flushPromises()
  return wrapper.emitted('commit').at(-1)[0]
}

describe('ReviewDialog', () => {
  it('opens on Iris\'s labels with her reason, and commits them', async () => {
    const wrapper = await mountReview({ reason: 'It looks ahead.', irisName: 'Willow' })
    expect(wrapper.findComponent(ThoughtStrip).text()).toBe('The river will flood the town.')
    expect(wrapper.findComponent(ThoughtStrip).props('type')).toBe('prediction')
    expect(toggle(wrapper, 'review-side').props('options').map((o) => o.label)).toEqual(['Use Willow\'s', 'Use mine'])
    expect(inBody('review-reason').textContent).toContain('Willow on the type: It looks ahead.')
    expect(shown(wrapper)).toEqual(IRIS)
    expect(await commit(wrapper)).toEqual(IRIS)
  })

  it('switches to the speaker\'s own labels, without Iris\'s reason', async () => {
    const wrapper = await mountReview({ reason: 'It looks ahead.' })
    toggle(wrapper, 'review-side').vm.$emit('update:modelValue', 'mine')
    await flushPromises()
    expect(inBody('review-reason')).toBeNull()
    expect(shown(wrapper)).toEqual(MINE)
    expect(await commit(wrapper)).toEqual(MINE)
  })

  it('shows no reason when Iris gave none', async () => {
    await mountReview()
    expect(inBody('review-reason')).toBeNull()
  })

  it('keeps the edits to each set when the other is shown', async () => {
    const wrapper = await mountReview()
    toggle(wrapper, 'review-type').vm.$emit('update:modelValue', 'question')
    wrapper.findComponent(ThoughtSliders).vm.$emit('update:verity', 0.3)
    wrapper.findComponent(ThoughtSliders).vm.$emit('update:valence', 0.7)
    select(wrapper, 'review-domain').vm.$emit('update:modelValue', 'health')
    select(wrapper, 'review-tier').vm.$emit('update:modelValue', 'private')
    await flushPromises()
    const edited = { type: 'question', verity: 0.3, valence: 0.7, domain: 'health', tier: 'private' }
    expect(shown(wrapper)).toEqual(edited)
    // A question has no verity to set.
    expect(wrapper.findComponent(ThoughtSliders).props('disableVerity')).toBe(true)
    toggle(wrapper, 'review-side').vm.$emit('update:modelValue', 'mine')
    select(wrapper, 'review-domain').vm.$emit('update:modelValue', 'art')
    await flushPromises()
    expect(shown(wrapper)).toEqual({ ...MINE, domain: 'art' })
    expect(wrapper.findComponent(ThoughtSliders).props('disableVerity')).toBe(false)
    toggle(wrapper, 'review-side').vm.$emit('update:modelValue', 'iris')
    await flushPromises()
    expect(shown(wrapper)).toEqual(edited)
    expect(await commit(wrapper)).toEqual(edited)
  })

  it('starts over on Iris\'s labels when given new ones', async () => {
    const wrapper = await mountReview()
    toggle(wrapper, 'review-side').vm.$emit('update:modelValue', 'mine')
    select(wrapper, 'review-domain').vm.$emit('update:modelValue', 'art')
    await flushPromises()
    const iris = { ...IRIS, type: 'reflection' }
    await wrapper.setProps({ iris, mine: { ...MINE } })
    expect(toggle(wrapper, 'review-side').props('modelValue')).toBe('iris')
    expect(shown(wrapper)).toEqual(iris)
    toggle(wrapper, 'review-side').vm.$emit('update:modelValue', 'mine')
    await flushPromises()
    expect(shown(wrapper)).toEqual(MINE)
  })

  it('offers every tier unless told which a reply may not use', async () => {
    const open = await mountReview()
    expect(select(open, 'review-tier').props('options').map((o) => o.disable)).toEqual([false, false, false])
    open.unmount()
    const limited = await mountReview({ allowsTier: (tier) => tier !== 'global' })
    expect(select(limited, 'review-tier').props('options').map((o) => [o.value, o.disable])).toEqual([
      ['private', false],
      ['local', false],
      ['global', true]
    ])
  })

  it('closes on Cancel without committing', async () => {
    const wrapper = await mountReview()
    inBody('review-cancel').click()
    await vi.waitFor(() => expect(wrapper.emitted('update:modelValue')).toEqual([[false]]))
    expect(wrapper.emitted('commit')).toBeUndefined()
  })
})

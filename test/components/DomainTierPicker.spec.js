import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtnToggle, QSelect, QTooltip, Screen } from 'quasar'
import { plugins, resetApp } from '../helpers/app.js'
import DomainTierPicker, { tierAllowed } from 'src/components/DomainTierPicker.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)
afterEach(resetApp)

function mountPicker (props = {}) {
  return mount(DomainTierPicker, { props: { domain: 'cognicism', tier: 'local', ...props }, attachTo: document.body, global: { plugins: plugins() } })
}

/** The picker on a phone: Quasar measures the screen on its first install, so it is set after that. */
function mountOnPhone (props) {
  mountPicker().unmount()
  Screen.lt.sm = true
  return mountPicker(props)
}
afterEach(() => { Screen.lt.sm = false })

const tiers = (wrapper) => wrapper.findComponent(QBtnToggle)

describe('DomainTierPicker', () => {
  it('puts the domain and the named tiers side by side, and passes on each choice', async () => {
    const wrapper = mountPicker()
    expect(wrapper.find('[data-test="shared"]').classes()).toEqual(expect.arrayContaining(['jot-pair', 'row']))
    expect(tiers(wrapper).props('padding')).toBe('0 6px')
    expect(tiers(wrapper).classes()).toContain('domain-tier-picker__tier--wide')
    expect(tiers(wrapper).props('options').map((o) => o.label)).toEqual(['Private', 'Local', 'Global'])
    expect(wrapper.findAllComponents(QTooltip)).toHaveLength(0)
    wrapper.findComponent(QSelect).vm.$emit('update:modelValue', 'health')
    tiers(wrapper).vm.$emit('update:modelValue', 'global')
    expect(wrapper.emitted('update:domain')).toEqual([['health']])
    expect(wrapper.emitted('update:tier')).toEqual([['global']])
  })

  it('stacks the named tiers on a row of their own on a phone', () => {
    const wrapper = mountOnPhone()
    expect(wrapper.find('[data-test="shared"]').classes()).toEqual(expect.arrayContaining(['domain-tier-picker__stacked', 'column']))
    expect(tiers(wrapper).props('padding')).toBe('10px 6px')
  })

  it('shows the tiers as icons named in tooltips when compact, side by side even on a phone', async () => {
    const wrapper = mountOnPhone({ compact: true })
    expect(wrapper.find('[data-test="shared"]').classes()).toContain('jot-pair')
    expect(tiers(wrapper).classes()).not.toContain('domain-tier-picker__tier--wide')
    expect(tiers(wrapper).props('options').map((o) => o.label)).toEqual([undefined, undefined, undefined])
    const tips = wrapper.findAllComponents(QTooltip)
    expect(tips).toHaveLength(3)
    tips[2].vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Global'))
  })

  it('turns off the tiers more visible than a reply\'s parent, and says why', () => {
    const wrapper = mountPicker({ tierLimit: 'local' })
    expect(tiers(wrapper).props('options').map((o) => [o.value, o.disable])).toEqual([['private', false], ['local', false], ['global', true]])
    expect(wrapper.find('[data-test="tier-limit"]').text()).toBe('A reply can\'t be more visible than the thought it answers, so it stays Local or narrower.')
  })

  it('gives its own reason for a limit when it has one, and none under a global parent', async () => {
    const wrapper = mountPicker({ tierLimit: 'private', limitNote: 'Only you can see drafts.' })
    expect(wrapper.find('[data-test="tier-limit"]').text()).toBe('Only you can see drafts.')
    await wrapper.setProps({ tierLimit: 'global' })
    expect(wrapper.find('[data-test="tier-limit"]').exists()).toBe(false)
    expect(tiers(wrapper).props('options').every((o) => !o.disable)).toBe(true)
  })

  it('allows only tiers no more visible than the limit, and any under no known limit', () => {
    expect(tierAllowed('private', 'local')).toBe(true)
    expect(tierAllowed('global', 'local')).toBe(false)
    expect(tierAllowed('global', null)).toBe(true)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtn, QCheckbox } from 'quasar'
import { plugins, resetApp } from '../helpers/app.js'
import { useSettingsStore } from 'src/stores/settings.js'
import ConfirmStake from 'src/components/ConfirmStake.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)
afterEach(resetApp)

async function mountConfirm (props = {}) {
  const wrapper = mount(ConfirmStake, {
    props: {
      modelValue: true,
      title: 'Stake this thought?',
      action: 'Stake',
      'onUpdate:modelValue': (open) => wrapper.setProps({ modelValue: open }),
      ...props
    },
    slots: { default: '<p data-test="at-stake">The river is rising.</p>' },
    attachTo: document.body,
    global: { plugins: plugins() }
  })
  await vi.waitFor(() => expect(inBody('confirm-stake')).not.toBeNull())
  return wrapper
}

const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)
const okButton = (wrapper) => wrapper.findAllComponents(QBtn).find((b) => b.vm.$attrs['data-test'] === 'confirm-stake-ok')

describe('ConfirmStake', () => {
  it('asks with its title, shows what is at stake, and confirms', async () => {
    const wrapper = await mountConfirm()
    expect(inBody('confirm-stake').textContent).toContain('Stake this thought?')
    expect(inBody('at-stake').textContent).toBe('The river is rising.')
    expect(okButton(wrapper).props()).toEqual(expect.objectContaining({ label: 'Stake', color: 'primary', textColor: undefined }))
    inBody('confirm-stake-ok').click()
    await flushPromises()
    expect(wrapper.emitted('confirm')).toEqual([[]])
    expect(useSettingsStore().confirmStakes).toBe(true)
  })

  it('takes the colours it is given', async () => {
    const wrapper = await mountConfirm({ color: 'negative', textColor: 'white', action: 'Vote' })
    expect(okButton(wrapper).props()).toEqual(expect.objectContaining({ label: 'Vote', color: 'negative', textColor: 'white' }))
    expect(wrapper.findComponent(QCheckbox).props('color')).toBe('negative')
  })

  it('stops asking once told not to ask again', async () => {
    const wrapper = await mountConfirm()
    wrapper.findComponent(QCheckbox).vm.$emit('update:modelValue', true)
    await flushPromises()
    inBody('confirm-stake-ok').click()
    await flushPromises()
    expect(wrapper.emitted('confirm')).toEqual([[]])
    expect(useSettingsStore().confirmStakes).toBe(false)
  })

  it('closes on Cancel without confirming', async () => {
    const wrapper = await mountConfirm()
    inBody('confirm-stake-cancel').click()
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('closes when dismissed, and asks afresh the next time it opens', async () => {
    const wrapper = await mountConfirm()
    wrapper.findComponent(QCheckbox).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(wrapper.findComponent(QCheckbox).props('modelValue')).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27 }))
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', keyCode: 27 }))
    await vi.waitFor(() => expect(wrapper.emitted('update:modelValue')).toEqual([[false]]))
    await wrapper.setProps({ modelValue: true })
    await vi.waitFor(() => expect(inBody('confirm-stake')).not.toBeNull())
    expect(wrapper.findComponent(QCheckbox).props('modelValue')).toBe(false)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })
})

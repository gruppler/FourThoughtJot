import { describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'

installQuasarPlugin()
setupPage()

const NO_KEY = { available: false, reason: 'The configured model has no API key. The administrator must configure it in Settings.', can_configure: true }

describe('Health settings', () => {
  it('have an administrator choose the models of Self-Health, not of Iris', async () => {
    const iris = JSON.stringify(rhizome.state.inference)
    const { find, wrapper, calls, router, health } = await openHealth('/health', { inference: NO_KEY }, { login: 'ada' })
    await find('agents-settings').trigger('click')
    await until(() => find('admin-models-mode-api').exists())
    expect(router.currentRoute.value.path).toBe('/health/settings')
    expect(find('admin-models-unset').exists()).toBe(true)
    expect(wrapper.text()).toContain('The Nurse, the Doctor, and the Specialist use the models chosen here')

    find('admin-models-mode-api').findComponent({ name: 'QRadio' }).vm.$emit('update:modelValue', 'api')
    await until(() => find('admin-models-save').attributes('disabled') === undefined)
    await find('admin-models-save').trigger('click')
    await until(() => find('admin-status').exists() && find('admin-status').text() === 'Saved')
    expect(calls).toEqual([{ path: '/api/inference/settings', body: { mode: 'api', model: 'gpt-6-sol', helper_model: 'gpt-6-sol', revision: 0 } }])
    expect(JSON.stringify(rhizome.state.inference)).toBe(iris)
    // The rest of Health learns that agents can work now.
    await until(() => health.canRun)
  })

  it('give a member the switch for private content, and say who chooses the models', async () => {
    const { find } = await openHealth('/health/settings', {})
    await flushPromises()
    expect(find('allow-external').exists()).toBe(true)
    expect(find('settings-member').text()).toContain("Your node's administrator chooses the models")
    expect(find('admin-models-mode').exists()).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'
import { useSessionStore } from 'src/stores/session.js'

installQuasarPlugin()
setupPage()

const NO_KEY = { available: false, reason: 'The configured model has no API key. The administrator must configure it in Settings.', can_configure: true }
const choose = (find, mode) => find(`admin-models-mode-${mode}`).findComponent({ name: 'QRadio' }).vm.$emit('update:modelValue', mode)
const chosen = (find, mode) => find(`admin-models-mode-${mode}`).findComponent({ name: 'QRadio' }).props('modelValue')

describe('Health\'s models, on Admin\'s Models page', () => {
  it('are where Health sends an administrator, and leave Iris\'s alone', async () => {
    const iris = JSON.stringify(rhizome.state.inference)
    const { find, wrapper, calls, router, health } = await openHealth('/health', { inference: NO_KEY }, { login: 'ada' })
    await find('agents-models').trigger('click')
    await until(() => find('admin-models-mode-api').exists())
    expect(router.currentRoute.value.fullPath).toBe('/admin/models?for=health')
    expect(find('admin-models-unset').exists()).toBe(true)
    expect(wrapper.text()).toContain('The Nurse, the Doctor, and the Specialist use the models chosen here')

    choose(find, 'api')
    await until(() => find('admin-models-save').attributes('disabled') === undefined)
    await find('admin-models-save').trigger('click')
    await until(() => find('admin-status').exists() && find('admin-status').text() === 'Saved')
    expect(calls).toEqual([{ path: '/api/inference/settings', body: { mode: 'api', model: 'gpt-6-sol', helper_model: 'gpt-6-sol', revision: 0 } }])
    expect(JSON.stringify(rhizome.state.inference)).toBe(iris)
    // The rest of Health learns that agents can work now.
    await until(() => health.canRun)
  })

  it('are beside Iris\'s, and what is not saved yet stays when switching', async () => {
    const { find, router } = await openHealth('/admin/models', {}, { login: 'ada' })
    const pick = async (label) => {
      await find('admin-models-for').findAll('button').find((b) => b.text() === label).trigger('click')
    }
    await until(() => find('admin-models-for').exists() && find('admin-models-mode-local').exists())
    expect(chosen(find, 'local')).toBe('local')
    choose(find, 'api')

    await pick('Health')
    await until(() => find('admin-models-unset').exists())
    expect(router.currentRoute.value.query.for).toBe('health')

    await pick('Iris')
    await until(() => !find('admin-models-unset').exists() && find('admin-models-mode-api').exists())
    expect(chosen(find, 'api')).toBe('api')
    expect(router.currentRoute.value.query.for).toBeUndefined()
  })
})

it('a change of the private content switch elsewhere reaches Health', async () => {
  const { health, state } = await openHealth('/health/chat', { inference: { ...NO_KEY, reason: 'External processing of your private content is disabled.' } })
  expect(health.canRun).toBe(false)
  state.inference = { available: true, reason: '' }
  await useSessionStore().setPrivateProcessing(!useSessionStore().privateProcessing.allow_external)
  await until(() => health.canRun)
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import ChangePasswordForm from 'src/components/ChangePasswordForm.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const alice = () => rhizome.state.accounts.find((a) => a.account.login_name === 'alice')
const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

async function openForm () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const wrapper = mount(ChangePasswordForm, { global: { plugins: plugins() } })
  await find(wrapper, 'change-password-open').trigger('click')
  return wrapper
}

async function fill (wrapper, current, next, confirm = next) {
  await find(wrapper, 'current-password').setValue(current)
  await find(wrapper, 'new-password').setValue(next)
  await find(wrapper, 'confirm-password').setValue(confirm)
}

describe('ChangePasswordForm', () => {
  it('is one button until opened', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const wrapper = mount(ChangePasswordForm, { global: { plugins: plugins() } })
    expect(find(wrapper, 'change-password').exists()).toBe(false)
    expect(find(wrapper, 'change-password-open').text()).toBe('Change password')
  })

  it('changes the password on the node and clears the fields', async () => {
    const wrapper = await openForm()
    await fill(wrapper, 'correct horse battery', 'a brand new phrase')
    await find(wrapper, 'change-password').trigger('submit')
    await vi.waitFor(() => expect(find(wrapper, 'change-password-message').text()).toBe('Password changed.'))
    expect(alice().password).toBe('a brand new phrase')
    expect(find(wrapper, 'current-password').element.value).toBe('')
  })

  it('cannot be sent until the new password is typed the same twice', async () => {
    const wrapper = await openForm()
    await fill(wrapper, 'correct horse battery', 'a brand new phrase', 'a brand new phrasE')
    expect(wrapper.text()).toContain('The new passwords do not match.')
    expect(find(wrapper, 'change-password-save').attributes('disabled')).toBeDefined()
  })

  it('shows the node\'s refusal and keeps what was typed', async () => {
    const wrapper = await openForm()
    await fill(wrapper, 'wrong guess', 'a brand new phrase')
    await find(wrapper, 'change-password').trigger('submit')
    await vi.waitFor(() => expect(find(wrapper, 'change-password-message').text()).toBe('current password is incorrect'))
    expect(find(wrapper, 'change-password-message').classes()).toContain('text-negative')
    expect(alice().password).toBe('correct horse battery')
    expect(find(wrapper, 'new-password').element.value).toBe('a brand new phrase')
  })

  it('clears and closes on Cancel', async () => {
    const wrapper = await openForm()
    await fill(wrapper, 'x', 'y')
    await find(wrapper, 'change-password-cancel').trigger('click')
    await flushPromises()
    expect(find(wrapper, 'change-password').exists()).toBe(false)
    await find(wrapper, 'change-password-open').trigger('click')
    expect(find(wrapper, 'current-password').element.value).toBe('')
  })
})

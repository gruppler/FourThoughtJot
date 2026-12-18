import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminPeoplePage from 'src/pages/admin/AdminPeoplePage.vue'
import { formatTimestamp } from 'src/utils/relative-time.js'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

async function mountAdmin () {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/people', component: AdminPeoplePage }])
  await router.push('/admin/people')
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const body = () => new DOMWrapper(document.body)
const account = (login) => rhizome.state.accounts.find((a) => a.account.login_name === login)
/** The card of the account `login` logs in as. */
const card = (wrapper, login) => wrapper.find(`[data-test="people-account"][data-login="${login}"]`)
const status = (wrapper) => find(wrapper, 'admin-status').exists() ? find(wrapper, 'admin-status').text() : ''

describe('AdminPeoplePage', () => {
  it('adds a speaker with what they may do', async () => {
    const { wrapper } = await mountAdmin()
    const form = find(wrapper, 'people-add')
    expect(form.find('[data-test="people-add-access-stake"]').attributes('aria-checked')).toBe('true')
    expect(form.find('[data-test="people-add-access-use_agents"]').attributes('aria-checked')).toBe('false')
    await find(wrapper, 'people-add-name').setValue('grace')
    await find(wrapper, 'people-add-password').setValue('fictional starting password')
    await form.find('[data-test="people-add-access-use_agents"]').trigger('click')
    await find(wrapper, 'people-add-submit').trigger('click')
    await vi.waitFor(() => expect(card(wrapper, 'grace').exists()).toBe(true))
    expect(account('grace').password).toBe('fictional starting password')
    expect(account('grace').access).toEqual({
      stake: true, use_local_models: false, use_paid_models: false, use_subscription_models: false, use_agents: true, use_web_search: false
    })
    expect(card(wrapper, 'grace').find('[data-test="people-access-use_agents"]').attributes('aria-checked')).toBe('true')
    expect(find(wrapper, 'people-add-name').element.value).toBe('')
    expect(find(wrapper, 'people-add-password').element.value).toBe('')
  })

  it('shows the password only when asked', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'people-add-password').attributes('type')).toBe('password')
    await find(wrapper, 'people-add-password-show').trigger('click')
    expect(find(wrapper, 'people-add-password').attributes('type')).toBe('text')
  })

  it('suspends a speaker only once asked, and reactivates them at once', async () => {
    const { wrapper } = await mountAdmin()
    expect(card(wrapper, 'alice').text()).toContain('Active')
    await card(wrapper, 'alice').find('[data-test="people-suspend"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-suspend-confirm"]').exists()).toBe(true))
    expect(body().find('[data-test="people-suspend-confirm"]').text())
      .toContain('Suspend Alice? They are signed out everywhere until reactivated.')
    await flushPromises()
    expect(account('alice').account.status).toBe('active')
    await body().find('[data-test="people-suspend-yes"]').trigger('click')
    await vi.waitFor(() => expect(account('alice').account.status).toBe('suspended'))
    await vi.waitFor(() => expect(card(wrapper, 'alice').text()).toContain('Suspended'))
    await vi.waitFor(() => expect(body().find('[data-test="people-suspend-confirm"]').exists()).toBe(false))
    const button = card(wrapper, 'alice').find('[data-test="people-suspend"]')
    expect(button.text()).toContain('Reactivate')
    await button.trigger('click')
    await vi.waitFor(() => expect(account('alice').account.status).toBe('active'))
    await vi.waitFor(() => expect(card(wrapper, 'alice').find('[data-test="people-suspend"]').text()).toContain('Suspend'))
  })

  it('changes what a speaker may do', async () => {
    const { wrapper } = await mountAdmin()
    const alice = card(wrapper, 'alice')
    expect(alice.text()).toContain('Search the web')
    await alice.find('[data-test="people-access-use_web_search"]').trigger('click')
    await vi.waitFor(() => expect(account('alice').access.use_web_search).toBe(true))
    await card(wrapper, 'alice').find('[data-test="people-access-stake"]').trigger('click')
    await vi.waitFor(() => expect(account('alice').access.stake).toBe(false))
    await vi.waitFor(() => expect(card(wrapper, 'alice').find('[data-test="people-access-stake"]').attributes('aria-checked')).toBe('false'))
    expect(account('alice').access.use_agents).toBe(true)
  })

  it('resets a password', async () => {
    const { wrapper } = await mountAdmin()
    await card(wrapper, 'alice').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-dialog"]').exists()).toBe(true))
    expect(body().find('[data-test="people-reset-dialog"]').text()).toContain('Alice')
    await body().find('[data-test="people-reset-password"]').setValue('fictional new password')
    await body().find('[data-test="people-reset-yes"]').trigger('click')
    await vi.waitFor(() => expect(account('alice').password).toBe('fictional new password'))
    await vi.waitFor(() => expect(status(wrapper)).toContain('Alice'))
    expect(status(wrapper)).not.toContain('fictional new password')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-dialog"]').exists()).toBe(false))
    // The password is not kept for the next reset.
    await card(wrapper, 'reader').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-password"]').exists()).toBe(true))
    expect(body().find('[data-test="people-reset-password"]').element.value).toBe('')
  })

  it("shows the node's reason for refusing a reset inside the dialog, and keeps it open", async () => {
    const { wrapper } = await mountAdmin()
    await card(wrapper, 'alice').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-dialog"]').exists()).toBe(true))
    const dialog = () => body().find('[data-test="people-reset-dialog"]')
    expect(dialog().text()).toContain('At least 10 characters.')
    await body().find('[data-test="people-reset-password"]').setValue('short')
    await body().find('[data-test="people-reset-yes"]').trigger('click')
    await vi.waitFor(() => expect(dialog().find('[data-test="admin-status"]').exists()).toBe(true))
    expect(dialog().find('[data-test="admin-status"]').text()).toContain('password must be at least 10 characters')
    expect(account('alice').password).toBe('correct horse battery')
    expect(body().find('[data-test="people-reset-password"]').element.value).toBe('short')
  })

  it('deletes a speaker only once asked, and says how many thoughts were released', async () => {
    rhizome.state.releasedStakes = 2
    const { wrapper } = await mountAdmin()
    await card(wrapper, 'alice').find('[data-test="people-delete"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-delete-confirm"]').exists()).toBe(true))
    expect(body().find('[data-test="people-delete-confirm"]').text())
      .toContain("Delete Alice? Their thoughts stay, no longer tied to a login. This can't be undone.")
    expect(account('alice')).toBeTruthy()
    await body().find('[data-test="people-delete-yes"]').trigger('click')
    await vi.waitFor(() => expect(account('alice')).toBeUndefined())
    await vi.waitFor(() => expect(card(wrapper, 'alice').exists()).toBe(false))
    expect(status(wrapper)).toContain('Deleted Alice; 2 thoughts released')
    // Their thoughts stay.
    expect(rhizome.state.entries.filter((e) => e.speaker_id === 'spk-alice')).toHaveLength(2)
  })

  it('says only that it deleted a speaker when no thoughts were released', async () => {
    const { wrapper } = await mountAdmin()
    await card(wrapper, 'reader').find('[data-test="people-delete"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-delete-yes"]').exists()).toBe(true))
    await body().find('[data-test="people-delete-yes"]').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toContain('Deleted Reader'))
    expect(status(wrapper)).not.toContain('0 thoughts')
  })

  it('offers no changes to an administrator', async () => {
    const { wrapper } = await mountAdmin()
    const ada = card(wrapper, 'ada')
    expect(ada.text()).toContain('Ada')
    expect(ada.text()).toContain('Administrator')
    for (const action of ['people-suspend', 'people-reset', 'people-delete']) {
      expect(ada.find(`[data-test="${action}"]`).exists(), action).toBe(false)
    }
    const toggles = ada.findAll('[data-test^="people-access-"]')
    expect(toggles).toHaveLength(6)
    for (const toggle of toggles) {
      expect(toggle.attributes('aria-checked')).toBe('true')
      expect(toggle.attributes('aria-disabled')).toBe('true')
    }
  })

  it('shows the last login', async () => {
    const { wrapper } = await mountAdmin()
    expect(card(wrapper, 'alice').text()).toContain(`Last signed in ${formatTimestamp('2026-12-16T09:30:00+00:00')}`)
    expect(card(wrapper, 'reader').text()).toContain('Never signed in')
  })

  it("shows the node's reason when it refuses a password", async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'people-add-name').setValue('grace')
    await find(wrapper, 'people-add-password').setValue('short')
    await find(wrapper, 'people-add-submit').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toContain('password must be at least 10 characters'))
    expect(account('grace')).toBeUndefined()
    expect(find(wrapper, 'people-add-name').element.value).toBe('grace')
  })
})

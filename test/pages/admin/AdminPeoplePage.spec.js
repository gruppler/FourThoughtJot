import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDialog, QTooltip } from 'quasar'
import { HttpResponse } from 'msw'
import { server } from '../../msw/server.js'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import AdminPeoplePage from 'src/pages/admin/AdminPeoplePage.vue'
import { formatTimestamp } from 'src/utils/relative-time.js'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

async function mountAdmin ({ transitions = false } = {}) {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/people', component: AdminPeoplePage }])
  await router.push('/admin/people')
  // Quasar's dialogs say they are hidden once their transition ends, which a stubbed transition never does.
  const stubs = transitions ? { transition: false } : {}
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router), stubs } })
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

  it("says why the node's accounts could not be read", async () => {
    server.use(...rhizome({ 'GET /api/admin/speakers': () => HttpResponse.json({ error: 'database is locked' }, { status: 500 }) }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe('database is locked')
    expect(wrapper.findAll('[data-test="people-account"]')).toHaveLength(0)
  })

  it('says the accounts could not be read when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'adminSpeakers').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe("This node's accounts could not be read.")
  })

  it('lists no one when the node sends no accounts', async () => {
    server.use(...rhizome({ 'GET /api/admin/speakers': () => HttpResponse.json({}) }))
    const { wrapper } = await mountAdmin()
    expect(wrapper.findAll('[data-test="people-account"]')).toHaveLength(0)
    expect(find(wrapper, 'admin-error').exists()).toBe(false)
    expect(wrapper.find('.q-skeleton').exists()).toBe(false)
  })

  it('names the password button by what it does next', async () => {
    const { wrapper } = await mountAdmin()
    const tooltip = find(wrapper, 'people-add-password-show').findComponent(QTooltip)
    tooltip.vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Show password'))
    await find(wrapper, 'people-add-password-show').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Hide password'))
  })

  it('adds no one from a form sent without a name or password, or while an add is under way', async () => {
    let finish
    const create = vi.spyOn(useRhizome(), 'createSpeaker').mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const { wrapper } = await mountAdmin()
    const submit = () => find(wrapper, 'people-add').find('form').trigger('submit')
    await submit()
    await flushPromises()
    await find(wrapper, 'people-add-name').setValue('grace')
    await submit()
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    await find(wrapper, 'people-add-password').setValue('fictional starting password')
    await submit()
    await flushPromises()
    await submit()
    await flushPromises()
    expect(create).toHaveBeenCalledTimes(1)
    finish({ speaker: { display_name: 'Grace' } })
    await vi.waitFor(() => expect(status(wrapper)).toBe('Added Grace'))
  })

  it('names a new speaker as typed when the node does not', async () => {
    server.use(...rhizome({ 'POST /api/admin/speakers': () => HttpResponse.json({ ok: true }, { status: 201 }) }))
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'people-add-name').setValue('  grace  ')
    await find(wrapper, 'people-add-password').setValue('fictional starting password')
    await find(wrapper, 'people-add-submit').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toBe('Added grace'))
    expect(find(wrapper, 'people-add-name').element.value).toBe('')
  })

  it("shows the node's reason when it will not reactivate a speaker", async () => {
    account('alice').account.status = 'suspended'
    const { wrapper } = await mountAdmin()
    server.use(...rhizome({ 'PUT /api/admin/speakers/:account_id': () => HttpResponse.json({ error: 'account is locked' }, { status: 400 }) }))
    await card(wrapper, 'alice').find('[data-test="people-suspend"]').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toBe('account is locked'))
    expect(card(wrapper, 'alice').text()).toContain('Suspended')
    expect(card(wrapper, 'alice').find('[data-test="people-suspend"]').text()).toContain('Reactivate')
  })

  it('puts a toggle back to what the node kept when it refuses the change', async () => {
    const { wrapper } = await mountAdmin()
    server.use(...rhizome({ 'PUT /api/admin/speakers/:account_id': () => HttpResponse.json({ error: 'not allowed' }, { status: 400 }) }))
    await card(wrapper, 'alice').find('[data-test="people-access-use_web_search"]').trigger('click')
    await vi.waitFor(() => expect(status(wrapper)).toBe('not allowed'))
    await vi.waitFor(() => expect(card(wrapper, 'alice').find('[data-test="people-access-use_web_search"]').attributes('aria-checked')).toBe('false'))
    expect(account('alice').access.use_web_search).toBeFalsy()
  })

  it('shows the new password in the reset dialog only when asked, naming the button by what it does next', async () => {
    const { wrapper } = await mountAdmin()
    await card(wrapper, 'alice').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-password"]').exists()).toBe(true))
    expect(body().find('[data-test="people-reset-password"]').attributes('type')).toBe('password')
    const tooltip = wrapper.findComponent(QDialog).findComponent(QTooltip)
    tooltip.vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Show password'))
    await body().find('[data-test="people-reset-password-show"]').trigger('click')
    expect(body().find('[data-test="people-reset-password"]').attributes('type')).toBe('text')
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Hide password'))
  })

  it('resets nothing from an empty password or a second press, and forgets the password when cancelled', async () => {
    let finish
    const reset = vi.spyOn(useRhizome(), 'resetSpeakerPassword').mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const { wrapper } = await mountAdmin()
    await card(wrapper, 'alice').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-dialog"]').exists()).toBe(true))
    const submit = () => body().find('[data-test="people-reset-dialog"] form').trigger('submit')
    await submit()
    await flushPromises()
    expect(reset).not.toHaveBeenCalled()
    await body().find('[data-test="people-reset-password"]').setValue('fictional new password')
    await submit()
    await flushPromises()
    await submit()
    await flushPromises()
    expect(reset).toHaveBeenCalledTimes(1)
    finish({ ok: true })
    await vi.waitFor(() => expect(status(wrapper)).toContain("Reset Alice's password"))
    // Opened again and cancelled, the dialog keeps nothing typed.
    await card(wrapper, 'alice').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-password"]').exists()).toBe(true))
    await body().find('[data-test="people-reset-password"]').setValue('another fictional password')
    const dialog = wrapper.findComponent(QDialog)
    // Asked to show while open, it stays as it is.
    dialog.vm.show()
    await flushPromises()
    expect(body().find('[data-test="people-reset-password"]').element.value).toBe('another fictional password')
    await body().findAll('[data-test="people-reset-dialog"] button').find((b) => b.text() === 'Cancel').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-dialog"]').exists()).toBe(false))
    expect(wrapper.findComponent(AdminPeoplePage).vm.newPassword).toBe('')
    expect(wrapper.findComponent(AdminPeoplePage).vm.resetting).toBe(null)
  })

  it('forgets a typed password once the reset dialog has closed', async () => {
    const { wrapper } = await mountAdmin({ transitions: true })
    await card(wrapper, 'alice').find('[data-test="people-reset"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-reset-password"]').exists()).toBe(true))
    await body().find('[data-test="people-reset-password"]').setValue('fictional new password')
    const page = wrapper.findComponent(AdminPeoplePage).vm
    expect(page.newPassword).toBe('fictional new password')
    // Closed from outside the dialog, it is still told it has hidden.
    page.resetting = null
    await vi.waitFor(() => expect(wrapper.findComponent(QDialog).emitted('hide')).toBeTruthy())
    expect(page.newPassword).toBe('')
  })

  it('starts no delete while a suspension is under way, and no suspension while a delete is', async () => {
    const { wrapper } = await mountAdmin()
    let finishUpdate
    let finishRemove
    const update = vi.spyOn(useRhizome(), 'updateSpeaker').mockReturnValueOnce(new Promise((resolve) => { finishUpdate = resolve }))
    const remove = vi.spyOn(useRhizome(), 'removeSpeaker').mockReturnValueOnce(new Promise((resolve) => { finishRemove = resolve }))
    const press = async (name) => {
      await vi.waitFor(() => expect(body().find(`[data-test="${name}"]`).exists()).toBe(true))
      await body().find(`[data-test="${name}"]`).trigger('click')
      await flushPromises()
    }
    await card(wrapper, 'alice').find('[data-test="people-suspend"]').trigger('click')
    await press('people-suspend-yes')
    await card(wrapper, 'reader').find('[data-test="people-delete"]').trigger('click')
    await press('people-delete-yes')
    expect(remove).not.toHaveBeenCalled()
    finishUpdate({ ok: true })
    await vi.waitFor(() => expect(status(wrapper)).toBe('Alice is suspended'))
    // The delete dialog stayed open; now it goes ahead.
    await press('people-delete-yes')
    expect(remove).toHaveBeenCalledTimes(1)
    await card(wrapper, 'reader').find('[data-test="people-suspend"]').trigger('click')
    await press('people-suspend-yes')
    expect(update).toHaveBeenCalledTimes(1)
    finishRemove({ ok: true, released_stakes: 0 })
    await vi.waitFor(() => expect(status(wrapper)).toBe('Deleted Reader'))
    expect(account('reader').account.status).toBe('active')
  })

  it("keeps the suspend dialog open with the node's reason when it refuses, and sends one request per press", async () => {
    const { wrapper } = await mountAdmin()
    let finish
    const update = vi.spyOn(useRhizome(), 'updateSpeaker').mockReturnValueOnce(new Promise((resolve, reject) => { finish = reject }))
    await card(wrapper, 'alice').find('[data-test="people-suspend"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-suspend-yes"]').exists()).toBe(true))
    await body().find('[data-test="people-suspend-yes"]').trigger('click')
    await body().find('[data-test="people-suspend-yes"]').trigger('click')
    expect(update).toHaveBeenCalledTimes(1)
    finish(new Error('account is locked'))
    const dialog = () => body().find('[data-test="people-suspend-confirm"]')
    await vi.waitFor(() => expect(dialog().find('[data-test="admin-status"]').text()).toBe('account is locked'))
    expect(account('alice').account.status).toBe('active')
    // Asked to show while open, it stays open; Cancel closes it.
    wrapper.findAllComponents(QDialog)[2].vm.show()
    await flushPromises()
    expect(dialog().exists()).toBe(true)
    await dialog().findAll('button').find((b) => b.text() === 'Cancel').trigger('click')
    await vi.waitFor(() => expect(dialog().exists()).toBe(false))
    expect(wrapper.findComponent(AdminPeoplePage).vm.suspending).toBe(null)
  })

  it("keeps the delete dialog open with the node's reason when it refuses, and sends one request per press", async () => {
    const { wrapper } = await mountAdmin()
    let finish
    const remove = vi.spyOn(useRhizome(), 'removeSpeaker').mockReturnValueOnce(new Promise((resolve, reject) => { finish = reject }))
    await card(wrapper, 'alice').find('[data-test="people-delete"]').trigger('click')
    await vi.waitFor(() => expect(body().find('[data-test="people-delete-yes"]').exists()).toBe(true))
    await body().find('[data-test="people-delete-yes"]').trigger('click')
    await body().find('[data-test="people-delete-yes"]').trigger('click')
    expect(remove).toHaveBeenCalledTimes(1)
    finish(new Error('account is locked'))
    const dialog = () => body().find('[data-test="people-delete-confirm"]')
    await vi.waitFor(() => expect(dialog().find('[data-test="admin-status"]').text()).toBe('account is locked'))
    expect(account('alice')).toBeTruthy()
    wrapper.findAllComponents(QDialog)[1].vm.show()
    await flushPromises()
    expect(dialog().exists()).toBe(true)
    await dialog().findAll('button').find((b) => b.text() === 'Cancel').trigger('click')
    await vi.waitFor(() => expect(dialog().exists()).toBe(false))
    expect(wrapper.findComponent(AdminPeoplePage).vm.deleting).toBe(null)
  })
})

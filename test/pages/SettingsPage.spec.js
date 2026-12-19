import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSelect } from 'quasar'
import { HttpResponse } from 'msw'
import { server, NODE } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import SettingsPage from 'src/pages/SettingsPage.vue'
import OutboxBadge from 'src/components/OutboxBadge.vue'
import OutboxList from 'src/components/OutboxList.vue'
import LoginPage from 'src/pages/LoginPage.vue'
import App from 'src/App.vue'
import { authGuard } from 'src/router/index.js'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function mountSettings () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/settings', component: SettingsPage },
    { path: '/login', component: LoginPage }
  ])
  await router.push('/settings')
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const toggle = (wrapper) => wrapper.find('[data-test="theme-toggle"]')
const selects = (wrapper) => wrapper.findAllComponents(QSelect)

describe('SettingsPage', () => {
  it('shows the account and the node', async () => {
    const { wrapper } = await mountSettings()
    expect(wrapper.find('.q-page').exists()).toBe(true)
    const account = wrapper.find('[data-test="account"]')
    expect(account.text()).toContain('Alice')
    expect(account.text()).toContain(NODE)
  })

  it('groups the account, appearance, defaults and outbox into headed cards', async () => {
    const { wrapper } = await mountSettings()
    const card = (name) => wrapper.find(`[data-test="${name}"]`)
    const heading = (name) => card(name).find('.text-subtitle1').text()
    for (const name of ['account-card', 'appearance-card', 'defaults-card', 'outbox-slot']) {
      expect(card(name).classes()).toEqual(expect.arrayContaining(['q-card', 'q-card--flat', 'q-card--bordered']))
    }
    expect(heading('account-card')).toBe('Account')
    expect(card('account-card').find('[data-test="account"]').text()).toContain('Alice')
    expect(card('account-card').find('[data-test="logout"]').exists()).toBe(true)
    expect(heading('appearance-card')).toBe('Appearance')
    expect(card('appearance-card').find('[data-test="theme-toggle"]').exists()).toBe(true)
    expect(heading('defaults-card')).toBe('Defaults')
    expect(card('defaults-card').findAllComponents(QSelect)).toHaveLength(2)
    expect(heading('outbox-slot')).toBe('Outbox')
    expect(wrapper.find('.settings-page').classes()).toContain('jot-stack')
  })

  it('cycles the theme auto → dark → light → auto on click', async () => {
    const { wrapper } = await mountSettings()
    const settings = useSettingsStore()
    expect(toggle(wrapper).text()).toContain('Auto theme')
    await toggle(wrapper).trigger('click')
    expect(settings.dark).toBe(true)
    expect(toggle(wrapper).text()).toContain('Dark theme')
    await toggle(wrapper).trigger('click')
    expect(settings.dark).toBe(false)
    expect(toggle(wrapper).text()).toContain('Light theme')
    await toggle(wrapper).trigger('click')
    expect(settings.dark).toBe('auto')
    expect(toggle(wrapper).text()).toContain('Auto theme')
  })

  it('resets the theme to auto on right-click', async () => {
    const { wrapper } = await mountSettings()
    const settings = useSettingsStore()
    await settings.setDark(false)
    const setDark = vi.spyOn(settings, 'setDark')
    const event = new MouseEvent('contextmenu', { cancelable: true, bubbles: true })
    toggle(wrapper).element.dispatchEvent(event)
    await flushPromises()
    expect(setDark).toHaveBeenCalledWith(null)
    expect(event.defaultPrevented).toBe(true)
    expect(settings.dark).toBe('auto')
  })

  it('turns the stake and vote confirmation off and on', async () => {
    const { wrapper } = await mountSettings()
    const settings = useSettingsStore()
    const toggle = wrapper.find('[data-test="confirm-stakes"]')
    expect(toggle.attributes('aria-checked')).toBe('true')
    await toggle.trigger('click')
    await flushPromises()
    expect(settings.confirmStakes).toBe(false)
    expect(toggle.attributes('aria-checked')).toBe('false')
    await toggle.trigger('click')
    await flushPromises()
    expect(settings.confirmStakes).toBe(true)
  })

  it('offers the tiers and domains and saves a changed default', async () => {
    const { wrapper } = await mountSettings()
    const settings = useSettingsStore()
    const setDefaults = vi.spyOn(settings, 'setDefaults')
    const [tier, domain] = selects(wrapper)
    expect(tier.props('modelValue')).toBe('local')
    expect(tier.props('options').map((o) => o.label)).toEqual(['Private', 'Local', 'Global'])
    expect(domain.props('modelValue')).toBe('cognicism')
    expect(domain.props('options').map((o) => o.value))
      .toEqual(['cognicism', 'health', 'art', 'finance', 'research'])
    expect(domain.props('options')[2].label).toBe('Art')
    expect(domain.props('options')[0].label).toBe('General')

    tier.vm.$emit('update:modelValue', 'global')
    await flushPromises()
    expect(setDefaults).toHaveBeenLastCalledWith({ tier: 'global' })
    domain.vm.$emit('update:modelValue', 'health')
    await flushPromises()
    expect(setDefaults).toHaveBeenLastCalledWith({ domain: 'health' })
    expect(settings.defaultTier).toBe('global')
    expect(settings.defaultDomain).toBe('health')
    expect(tier.props('modelValue')).toBe('global')
  })

  it('shows the outbox list, leaving the badge to the layout', async () => {
    const outbox = useOutboxStore()
    outbox.items = [{
      clientId: 'c1',
      kind: 'stake',
      payload: { thought: 'Waiting.' },
      queuedAt: '2026-12-05T10:00:00.000Z',
      attempts: 0,
      lastError: null,
      state: 'queued',
      speakerId: 'spk-alice',
      nodeUrl: NODE
    }]
    const { wrapper } = await mountSettings()
    const slot = wrapper.find('[data-test="outbox-slot"]')
    expect(slot.findComponent(OutboxList).exists()).toBe(true)
    expect(slot.text()).toContain('Outbox')
    expect(slot.text()).toContain('Waiting.')
    expect(wrapper.findComponent(OutboxBadge).exists()).toBe(false)
  })

  it('logs out and goes to login', async () => {
    const { router, wrapper } = await mountSettings()
    const session = useSessionStore()
    const logout = vi.spyOn(session, 'logout')
    await wrapper.find('[data-test="logout"]').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(logout).toHaveBeenCalledTimes(1)
    expect(session.status).toBe('anonymous')
    expect(router.currentRoute.value.query).toEqual({})
    await flushPromises()
    expect(wrapper.text()).not.toContain('Logged out on this device only')
  })

  it('logs out once on a double-click', async () => {
    const { router, wrapper } = await mountSettings()
    const logout = vi.spyOn(useSessionStore(), 'logout')
    const button = wrapper.find('[data-test="logout"]')
    button.trigger('click')
    button.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('shows the button as loading while logging out', async () => {
    let release
    server.use(...rhizome({
      'POST /api/account/logout': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ authenticated: false }))
      })
    }))
    const { router, wrapper } = await mountSettings()
    await wrapper.find('[data-test="logout"]').trigger('click')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(wrapper.find('[data-test="logout"] .q-spinner').exists()).toBe(true)
    release()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
  })

  it('shows no notice when the node had already ended the session', async () => {
    const { router, wrapper } = await mountSettings()
    server.use(...rhizome({
      'POST /api/account/logout': () => HttpResponse.json({ error: 'not logged in' }, { status: 401 })
    }))
    await wrapper.find('[data-test="logout"]').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(useSessionStore().lastError?.kind).toBe('auth')
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('ends at the notice, not the expiry redirect, when mounted under App', async () => {
    rhizome.signIn('alice')
    const router = memoryRouter([
      { path: '/settings', component: SettingsPage, meta: { auth: true } },
      { path: '/login', component: LoginPage }
    ])
    router.beforeEach(authGuard)
    await router.push('/settings')
    const wrapper = mount(App, { global: { plugins: plugins(router) } })
    await vi.waitFor(() => expect(wrapper.find('[data-test="logout"]').exists()).toBe(true))
    server.use(...rhizome({ 'POST /api/account/logout': () => HttpResponse.error() }))
    const replace = vi.spyOn(router, 'replace')
    await wrapper.find('[data-test="logout"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-test="notice"]').exists()).toBe(true))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/login?notice=local-logout')
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it('tells the login page when only the local session ended', async () => {
    const { router, wrapper } = await mountSettings()
    server.use(...rhizome({ 'POST /api/account/logout': () => HttpResponse.error() }))
    await wrapper.find('[data-test="logout"]').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(router.currentRoute.value.query).toEqual({ notice: 'local-logout' })
    await flushPromises()
    expect(wrapper.find('[data-test="notice"]').text()).toBe('Logged out on this device only')
  })
})

describe('SettingsPage private content', () => {
  const alice = () => rhizome.state.accounts.find((a) => a.account.login_name === 'alice')

  it('lets an account with outside models allow them to process private content', async () => {
    const { wrapper } = await mountSettings()
    const toggle = wrapper.findComponent('[data-test="allow-external"]')
    expect(toggle.props('modelValue')).toBe(false)
    expect(wrapper.find('[data-test="privacy-card"]').text()).toContain('Private thoughts are never broadcast in either setting.')
    toggle.vm.$emit('update:modelValue', true)
    await vi.waitFor(() => expect(wrapper.find('[data-test="privacy-message"]').text()).toBe('Saved.'))
    expect(alice().allowExternal).toBe(true)
    expect(useSessionStore().privateProcessing).toEqual({ eligible: true, allow_external: true })
  })

  it('is hidden from an account without outside models', async () => {
    Object.assign(alice().access, { use_paid_models: false, use_subscription_models: false })
    const { wrapper } = await mountSettings()
    expect(wrapper.find('[data-test="privacy-card"]').exists()).toBe(false)
  })

  it('shows the node\'s refusal and keeps the setting', async () => {
    const { wrapper } = await mountSettings()
    alice().access.use_paid_models = false
    wrapper.findComponent('[data-test="allow-external"]').vm.$emit('update:modelValue', true)
    await vi.waitFor(() => expect(wrapper.find('[data-test="privacy-message"]').text()).toBe('Third-party model access is not enabled for this account'))
    expect(useSessionStore().privateProcessing.allow_external).toBe(false)
  })

  it('says the preference was not saved when the failure has no message', async () => {
    const { wrapper } = await mountSettings()
    vi.spyOn(useSessionStore(), 'setPrivateProcessing').mockRejectedValue(new Error(''))
    wrapper.findComponent('[data-test="allow-external"]').vm.$emit('update:modelValue', true)
    await vi.waitFor(() => expect(wrapper.find('[data-test="privacy-message"]').text()).toBe('Could not save preference'))
    expect(useSessionStore().privateProcessing.allow_external).toBe(false)
  })
})

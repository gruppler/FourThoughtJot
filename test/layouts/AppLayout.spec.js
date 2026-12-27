import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDrawer, QFooter, QLayout, QRouteTab, QTooltip } from 'quasar'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useModulesStore } from 'src/stores/modules.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import AppLayout from 'src/layouts/AppLayout.vue'
import OutboxBadge from 'src/components/OutboxBadge.vue'
import { useSettingsStore } from 'src/stores/settings.js'
import { shouldShowAfterUpdate } from 'src/utils/changelog.js'
import { iconPath } from '../helpers/icon.js'
import ICONS from 'src/icons.js'

// src/changelog.json has no releases until the first one, so whether this
// load follows an update is decided here.
vi.mock('src/utils/changelog.js', async (original) => ({ ...(await original()), shouldShowAfterUpdate: vi.fn(() => false) }))

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const Page = (name) => ({ name, render: () => h('p', { class: name }, name) })

async function mountLayout ({ wide = false, login = 'alice' } = {}) {
  rhizome.signIn(login)
  await useSessionStore().init()
  const router = memoryRouter([
    {
      path: '/',
      component: AppLayout,
      children: [
        { path: '', component: Page('feed') },
        { path: 'compose', component: Page('compose') },
        { path: 'settings', component: Page('settings') },
        { path: 't/:id', component: Page('thread') },
        { path: 'health/chat', component: Page('nurse') },
        { path: 'health', component: { data: () => ({ typed: '' }), render () { return h('input', { value: this.typed, onInput: (e) => { this.typed = e.target.value } }) } }, meta: { module: 'health' } }
      ]
    },
    { path: '/login', component: Page('login') }
  ])
  await router.push('/')
  const wrapper = mount({ render: () => h(RouterView) }, {
    attachTo: document.body,
    global: { plugins: plugins(router) }
  })
  Object.assign(wrapper.findComponent(AppLayout).vm.$q.screen.gt, { xs: wide, sm: false })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

async function openMenu (wrapper) {
  await find(wrapper, 'account').trigger('click')
  await flushPromises()
  return (name) => document.body.querySelector(`[data-test="${name}"]`)
}

describe('AppLayout', () => {
  it.each([[true, '/health'], [false, '/']])("clears a module's page for another account, offered it: %s", async (offered, path) => {
    const { router, wrapper } = await mountLayout()
    const modules = useModulesStore()
    vi.spyOn(modules, 'supports').mockResolvedValue(offered)
    await router.push('/health')
    await wrapper.find('input').setValue('Past illnesses')
    const session = useSessionStore()
    const { account } = session
    // The same account again keeps what it typed.
    session.account = { ...account }
    await flushPromises()
    expect(wrapper.find('input').element.value).toBe('Past illnesses')
    session.account = { ...account, speaker: { ...account.speaker, speaker_id: 'spk-other' } }
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(path)
    expect(wrapper.html()).not.toContain('Past illnesses')
    if (offered) expect(wrapper.find('input').element.value).toBe('')
  })

  it("opens What's new once after an update with unseen releases, as its setting asks", async () => {
    shouldShowAfterUpdate.mockReturnValueOnce(true)
    const { router } = await mountLayout()
    await vi.waitFor(() => expect(router.currentRoute.value.hash).toBe('#whats-new'))
    expect(shouldShowAfterUpdate).toHaveBeenLastCalledWith(useSettingsStore().whatsNewAfterUpdate)
    expect(document.body.querySelector('[data-test="whats-new"]')).not.toBeNull()
  })

  it("leaves What's new closed otherwise, and closes it on request", async () => {
    const { router, wrapper } = await mountLayout()
    expect(router.currentRoute.value.hash).toBe('')
    await router.push('/#whats-new')
    await flushPromises()
    wrapper.findComponent({ name: 'WhatsNewDialog' }).vm.$emit('update:modelValue', false)
    await vi.waitFor(() => expect(router.currentRoute.value.hash).toBe(''))
  })

  it('shows the title, the outbox badge and the routed page', async () => {
    useOutboxStore().items = [{ clientId: 'c', kind: 'vote', payload: {}, queuedAt: '', attempts: 0, lastError: null, state: 'queued', speakerId: 'spk-alice', nodeUrl: 'http://node.test' }]
    const { wrapper } = await mountLayout()
    expect(wrapper.find('.q-header').text()).toContain('FourThought Jot')
    // The app icon, decorative, in an avatar just before the title.
    const icon = wrapper.find('.q-header [data-test="app-icon"]')
    expect(icon.find('img').attributes('src')).toMatch(/app-icon/)
    expect(icon.find('img').attributes('alt')).toBe('')
    expect(icon.element.nextElementSibling.classList).toContain('q-toolbar__title')
    expect(wrapper.find('.q-header').classes()).toContain('text-on-primary')
    expect(wrapper.find('.q-header').findComponent(OutboxBadge).text()).toBe('1')
    expect(wrapper.find('.q-page-container .feed').exists()).toBe(true)
  })

  it('uses bottom tabs on narrow screens', async () => {
    const { router, wrapper } = await mountLayout()
    expect(wrapper.findComponent(QDrawer).exists()).toBe(false)
    const footer = wrapper.findComponent(QFooter)
    expect(footer.classes()).toContain('text-on-primary')
    const tabs = footer.findAllComponents(QRouteTab)
    expect(tabs.map((tab) => [tab.props('to'), tab.text()])).toEqual([
      ['/', 'Feed'],
      ['/chat', 'Ask Iris'],
      ['/settings', 'Settings']
    ])
    await tabs[2].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
  })

  it('offers Reload once a new version is waiting, holding it while a stake runs', async () => {
    const { wrapper } = await mountLayout()
    expect(wrapper.find('[data-test="app-update"]').exists()).toBe(false)
    const update = await import('src/services/app-update.js')
    const { useComposerStore } = await import('src/stores/composer.js')
    const postMessage = vi.fn()
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: new EventTarget() })
    useComposerStore().staking = true
    update.setAutoUpdate(true)
    update.offerUpdate({ waiting: { postMessage } })
    // Hidden while staking: it waits.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    update.holdUpdate('nothing', false)
    expect(postMessage).not.toHaveBeenCalled()
    delete document.visibilityState
    await flushPromises()
    expect(wrapper.find('[data-test="app-update"]').text()).toContain('A new version of Jot is ready')
    await wrapper.find('[data-test="app-update-reload"]').trigger('click')
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    delete navigator.serviceWorker
  })

  it('lets an idle page reload in view only on the feed or a thread with nothing typed', async () => {
    const update = await import('src/services/app-update.js')
    const check = vi.spyOn(update, 'setIdleCheck')
    const { router } = await mountLayout()
    const may = check.mock.calls.at(-1)[0]
    expect(may()).toBe(true)
    window.dispatchEvent(new Event('input'))
    expect(may()).toBe(false)
    await router.push('/settings')
    expect(may()).toBe(false)
    await router.push('/')
    expect(may()).toBe(true)
  })

  it('has no agent tab for an account without the agent', async () => {
    const { wrapper } = await mountLayout({ login: 'reader' })
    expect(wrapper.findComponent(QFooter).findAllComponents(QRouteTab).map((tab) => tab.text())).toEqual(['Feed', 'Settings'])
  })

  it('adds an Admin tab for the node\'s administrators', async () => {
    const { wrapper } = await mountLayout({ login: 'ada' })
    expect(wrapper.findComponent(QFooter).findAllComponents(QRouteTab).map((tab) => [tab.props('to'), tab.text()])).toEqual([
      ['/', 'Feed'], ['/chat', 'Ask Iris'], ['/settings', 'Settings'], ['/admin', 'Admin']
    ])
  })

  it("names the agent tab after the node's agent", async () => {
    rhizome.state.irisName = 'Sage'
    const { wrapper } = await mountLayout()
    await vi.waitFor(() => expect(wrapper.findComponent(QFooter).findAllComponents(QRouteTab)[1].text()).toBe('Ask Sage'))
  })

  it('uses a mini side rail on wide screens', async () => {
    const { router, wrapper } = await mountLayout({ wide: true })
    expect(wrapper.findComponent(QFooter).exists()).toBe(false)
    const drawer = wrapper.findComponent(QDrawer)
    expect(drawer.props('mini')).toBe(true)
    const items = drawer.findAll('[data-test="rail-item"]')
    expect(items.map((item) => item.text())).toEqual(['Feed', 'Ask Iris', 'Settings'])
    await items[2].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
  })

  it('names its entries when full, with the pages of the open section and the thread opened from it', async () => {
    server.use(http.get(`${NODE}/apps/self-health/api/account`, () => HttpResponse.json({ account: { account_id: 'acct-alice' } })))
    const { router, wrapper } = await mountLayout({ wide: true })
    const pages = () => wrapper.findAll('[data-test="rail-page"]').map((p) => [p.text(), p.attributes('aria-current')])
    const lit = () => wrapper.findAll('[data-test="rail-item"]').filter((i) => i.classes('q-item--active')).map((i) => i.text())
    await vi.waitFor(() => expect(wrapper.text()).toContain('Health'))
    expect(pages()).toEqual([])
    await find(wrapper, 'rail-toggle').trigger('click')
    expect(useSettingsStore().nav).toBe('full')
    expect(wrapper.findComponent(QDrawer).props('mini')).toBe(false)
    await router.push('/health/chat')
    await flushPromises()
    expect(lit()).toEqual(['Health'])
    expect(pages()).toEqual([['Nurse', 'page'], ['Trends', undefined], ['Reports', undefined], ['Story', undefined], ['Thoughts', undefined]])
    await router.push('/t/1')
    await flushPromises()
    expect(lit()).toEqual(['Health'])
    expect(pages().at(-1)).toEqual(['Thread', 'page'])
    await find(wrapper, 'rail-toggle').trigger('click')
    expect(pages()).toEqual([])
    expect(lit()).toEqual(['Health'])
  })

  it('keeps the tab of a thread and of a section\'s own page lit on narrow screens', async () => {
    server.use(http.get(`${NODE}/apps/self-health/api/account`, () => HttpResponse.json({ account: { account_id: 'acct-alice' } })))
    const { router, wrapper } = await mountLayout()
    const lit = () => wrapper.findAll('[role="tab"][aria-selected="true"]').map((tab) => tab.text())
    await vi.waitFor(() => expect(wrapper.find('.q-footer').text()).toContain('Health'))
    await router.push('/t/1')
    await vi.waitFor(() => expect(lit()).toEqual(['Feed']))
    await router.push('/health/chat')
    await vi.waitFor(() => expect(lit()).toEqual(['Health']))
    await router.push('/t/1')
    await flushPromises()
    expect(lit()).toEqual(['Health'])
  })

  it('keeps the header and the side rail fixed while the page scrolls', async () => {
    const { wrapper } = await mountLayout({ wide: true })
    const [header, middle] = wrapper.findComponent(QLayout).props('view').split(' ')
    expect(header[1]).toBe('H')
    expect(middle[0]).toBe('L')
  })

  it('names each rail item in a tooltip', async () => {
    const { wrapper } = await mountLayout({ wide: true })
    wrapper.findComponent(QDrawer).findAllComponents(QTooltip)[1].vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Ask Iris'))
  })

  it('follows a change of screen width', async () => {
    const { wrapper } = await mountLayout()
    wrapper.findComponent(AppLayout).vm.$q.screen.gt.xs = true
    await flushPromises()
    expect(wrapper.findComponent(QFooter).exists()).toBe(false)
    expect(wrapper.findComponent(QDrawer).exists()).toBe(true)
  })

  it('shows the account and its node in a menu that opens Settings', async () => {
    const { router, wrapper } = await mountLayout()
    expect(find(wrapper, 'account').attributes('aria-label')).toBe('Account menu')
    const menu = await openMenu(wrapper)
    expect(menu('account-name').textContent).toBe('Alice')
    expect(menu('account-node').textContent).toBe(new URL(NODE).host)
    expect(iconPath(menu('account-header').querySelector('.q-item__section--avatar .q-icon'))).toBe(ICONS.account)
    menu('menu-settings').click()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
  })

  it('leaves the node out of the menu when its address is missing or unreadable', async () => {
    const { wrapper } = await mountLayout()
    const session = useSessionStore()
    session.nodeUrl = null
    const menu = await openMenu(wrapper)
    expect(menu('account-name').textContent).toBe('Alice')
    expect(menu('account-node')).toBeNull()
    session.nodeUrl = 'not a node address'
    await flushPromises()
    expect(menu('account-node')).toBeNull()
    session.nodeUrl = NODE
    await flushPromises()
    expect(menu('account-node').textContent).toBe(new URL(NODE).host)
  })

  it('holds a new version while a stake is reviewed, Iris answers or a dialog is open', async () => {
    const { router } = await mountLayout()
    const { isBusy } = await import('src/services/app-update.js')
    const { useComposerStore } = await import('src/stores/composer.js')
    const { useChatStore } = await import('src/stores/chat.js')
    expect(isBusy()).toBe(false)
    useComposerStore().reviewing = true
    expect(isBusy()).toBe(true)
    useComposerStore().reviewing = false
    useChatStore().running = true
    expect(isBusy()).toBe(true)
    useChatStore().running = false
    expect(isBusy()).toBe(false)
    await router.push('/#whats-new')
    expect(isBusy()).toBe(true)
  })

  it('logs out from the menu and goes to login', async () => {
    const { router, wrapper } = await mountLayout()
    const logout = vi.spyOn(useSessionStore(), 'logout')
    const menu = await openMenu(wrapper)
    menu('menu-logout').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.query).toEqual({})
  })

  it("ends this browser's push subscription when logging out", async () => {
    const subscription = { endpoint: 'https://push.example/sub/1', unsubscribe: vi.fn(async () => true) }
    vi.stubGlobal('PushManager', function PushManager () {})
    vi.stubGlobal('Notification', { permission: 'granted' })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) }
    })
    try {
      const { router, wrapper } = await mountLayout()
      const speaker = useSessionStore().speakerId
      rhizome.state.pushSubscriptions[speaker] = [{ endpoint: subscription.endpoint }]
      await wrapper.findComponent(AppLayout).vm.logout()
      expect(router.currentRoute.value.path).toBe('/login')
      expect(rhizome.state.pushSubscriptions[speaker]).toEqual([])
      expect(subscription.unsubscribe).toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      delete navigator.serviceWorker
    }
  })

  it('logs out once when asked twice', async () => {
    const { router, wrapper } = await mountLayout()
    const logout = vi.spyOn(useSessionStore(), 'logout')
    const layout = wrapper.findComponent(AppLayout).vm
    const first = layout.logout()
    expect(layout.loggingOut).toBe(true)
    await layout.logout()
    await first
    expect(logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/login')
    expect(layout.loggingOut).toBe(false)
  })

  it('tells login when only the local session ended', async () => {
    const { router, wrapper } = await mountLayout()
    server.use(...rhizome({ 'POST /api/account/logout': () => HttpResponse.error() }))
    const menu = await openMenu(wrapper)
    menu('menu-logout').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(router.currentRoute.value.query).toEqual({ notice: 'local-logout' })
  })

  it('sends no notice when the node had already ended the session', async () => {
    const { router, wrapper } = await mountLayout()
    server.use(...rhizome({
      'POST /api/account/logout': () => HttpResponse.json({ error: 'not logged in' }, { status: 401 })
    }))
    const menu = await openMenu(wrapper)
    menu('menu-logout').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(router.currentRoute.value.query).toEqual({})
  })
})

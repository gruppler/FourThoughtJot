import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSelect } from 'quasar'
import { http, HttpResponse } from 'msw'
import { installWebExt } from '../fakes/webext.js'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { plugins, resetApp } from '../helpers/app.js'
import { KEYS } from 'src/persistence/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { createRelay } from 'app/src-bex/relay.js'
import OptionsPage from 'src/pages/OptionsPage.vue'

installQuasarPlugin()

const INVALID = 'Must be a valid http:// or https:// address'

let fake

beforeEach(() => {
  vi.stubEnv('MODE', 'bex')
  fake = installWebExt()
  const relay = createRelay(fake)
  fake.runtime.onMessage.addListener((message) => relay.handle(message))
})

afterEach(resetApp)

const saveNode = (origin = NODE) => { fake.state.storage[KEYS.nodeUrl] = origin }
const grant = (origin = NODE) => fake.state.permissions.origins.push(origin + '/*')

/** Mounts the page after the session has loaded, as App does, then forgets the mount's calls. */
async function mountOptions () {
  await useSessionStore().init()
  const wrapper = mount(OptionsPage, { global: { plugins: plugins() } })
  await flushPromises()
  fake.runtime.sendMessage.mockClear()
  fake.permissions.request.mockClear()
  return wrapper
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const sentTypes = () => fake.runtime.sendMessage.mock.calls.map(([m]) => m.type)

async function typeNode (wrapper, value) {
  await find(wrapper, 'node-input').setValue(value)
}

async function logIn (wrapper) {
  await wrapper.find('input[name="login_name"]').setValue('alice')
  await wrapper.find('input[name="password"]').setValue('correct horse battery')
  await wrapper.find('form').trigger('submit')
  await vi.waitFor(() => expect(find(wrapper, 'account').exists()).toBe(true))
}

describe('OptionsPage', () => {
  it('asks the background for the node status on mount', async () => {
    saveNode()
    grant()
    await useSessionStore().init()
    const wrapper = mount(OptionsPage, { global: { plugins: plugins() } })
    await flushPromises()
    expect(fake.runtime.sendMessage).toHaveBeenCalledWith({ type: 'node.status' })
    expect(find(wrapper, 'save').classes()).toEqual(expect.arrayContaining(['bg-primary', 'text-on-primary']))
    expect(fake.permissions.request).not.toHaveBeenCalled()
  })

  it('prefills the saved node', async () => {
    saveNode()
    grant()
    const wrapper = await mountOptions()
    expect(find(wrapper, 'node-input').element.value).toBe(NODE)
    expect(find(wrapper, 'grant').exists()).toBe(false)
  })

  it('starts empty, with no grant section, when no node is saved', async () => {
    const wrapper = await mountOptions()
    expect(find(wrapper, 'node-input').element.value).toBe('')
    expect(find(wrapper, 'grant').exists()).toBe(false)
  })

  it('keeps the page usable when the background cannot be reached', async () => {
    fake.runtime.onMessage.listeners.length = 0
    const wrapper = await mountOptions()
    expect(find(wrapper, 'grant').exists()).toBe(false)
    expect(wrapper.find('form').exists()).toBe(true)
  })

  describe('Save (Review Focus 4)', () => {
    it('saves the normalized origin of a URL with a path and no scheme', async () => {
      server.use(http.get('https://node.example.com/api/account', () =>
        HttpResponse.json(rhizome.signIn('alice'))))
      const wrapper = await mountOptions()
      await typeNode(wrapper, 'node.example.com/x/')
      await find(wrapper, 'save').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'account').exists()).toBe(true))
      expect(fake.permissions.request).toHaveBeenCalledWith({ origins: ['https://node.example.com/*'] })
      expect(fake.state.storage[KEYS.nodeUrl]).toBe('https://node.example.com')
      expect(find(wrapper, 'node-input').element.value).toBe('https://node.example.com')
      expect(find(wrapper, 'account').text()).toContain('https://node.example.com')
      expect(find(wrapper, 'account').text()).toContain('Alice')
      expect(find(wrapper, 'grant').exists()).toBe(false)
    })

    it('rejects an unsupported scheme without sending anything', async () => {
      const wrapper = await mountOptions()
      await typeNode(wrapper, 'ftp://x')
      await find(wrapper, 'save').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain(INVALID)
      expect(fake.runtime.sendMessage).not.toHaveBeenCalled()
      expect(fake.permissions.request).not.toHaveBeenCalled()
      expect(KEYS.nodeUrl in fake.state.storage).toBe(false)
    })

    it('clears the validation text on a valid save', async () => {
      fake.state.grantOnRequest = false
      const wrapper = await mountOptions()
      await typeNode(wrapper, 'javascript:alert(1)')
      await find(wrapper, 'save').trigger('click')
      expect(wrapper.text()).toContain(INVALID)
      await typeNode(wrapper, NODE)
      await find(wrapper, 'save').trigger('click')
      await flushPromises()
      expect(wrapper.text()).not.toContain(INVALID)
    })

    it('requests host access within the click, before any message', async () => {
      fake.state.grantOnRequest = false
      const wrapper = await mountOptions()
      await typeNode(wrapper, NODE)
      find(wrapper, 'save').trigger('click')
      expect(fake.permissions.request).toHaveBeenCalledTimes(1)
      expect(fake.runtime.sendMessage).not.toHaveBeenCalled()
      await flushPromises()
      expect(sentTypes()[0]).toBe('node.set')
      expect(fake.permissions.request.mock.invocationCallOrder[0])
        .toBeLessThan(fake.runtime.sendMessage.mock.invocationCallOrder[0])
    })

    it('saves the node and shows Grant access when access is denied', async () => {
      fake.state.grantOnRequest = false
      const wrapper = await mountOptions()
      await typeNode(wrapper, NODE)
      await find(wrapper, 'save').trigger('click')
      await flushPromises()
      expect(fake.state.storage[KEYS.nodeUrl]).toBe(NODE)
      expect(useSessionStore().nodeUrl).toBe(NODE)
      expect(find(wrapper, 'grant').exists()).toBe(true)
      expect(sentTypes()).toEqual(['node.set'])
    })

    it('shows a rejected request and still saves the node', async () => {
      fake.permissions.request.mockRejectedValueOnce(new Error('needs a user gesture'))
      const wrapper = await mountOptions()
      await typeNode(wrapper, NODE)
      await find(wrapper, 'save').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'node-error').text()).toBe('needs a user gesture')
      expect(fake.state.storage[KEYS.nodeUrl]).toBe(NODE)
      expect(find(wrapper, 'grant').exists()).toBe(true)
    })

    it('shows a failure to save the node', async () => {
      const wrapper = await mountOptions()
      fake.runtime.onMessage.listeners.length = 0
      await typeNode(wrapper, NODE)
      await find(wrapper, 'save').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'node-error').text()).toContain('Receiving end does not exist')
    })

    it('saves once on a double-click', async () => {
      fake.state.grantOnRequest = false
      const wrapper = await mountOptions()
      await typeNode(wrapper, NODE)
      const button = find(wrapper, 'save')
      button.trigger('click')
      button.trigger('click')
      await flushPromises()
      expect(fake.permissions.request).toHaveBeenCalledTimes(1)
      expect(sentTypes()).toEqual(['node.set'])
    })

    it('uses chrome when there is no browser global', async () => {
      delete globalThis.browser
      fake.state.grantOnRequest = false
      const wrapper = await mountOptions()
      await typeNode(wrapper, NODE)
      await find(wrapper, 'save').trigger('click')
      await flushPromises()
      expect(fake.permissions.request).toHaveBeenCalledTimes(1)
    })
  })

  describe('Grant access', () => {
    async function mountDenied () {
      saveNode()
      const wrapper = await mountOptions()
      expect(find(wrapper, 'grant').exists()).toBe(true)
      return wrapper
    }

    it('shows why access is needed', async () => {
      const wrapper = await mountDenied()
      expect(find(wrapper, 'grant').text()).toContain(`Grant access to ${NODE} in Options`)
    })

    it('requests access within the click, then refreshes the node status', async () => {
      const wrapper = await mountDenied()
      find(wrapper, 'grant-access').trigger('click')
      expect(fake.permissions.request).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
      expect(fake.runtime.sendMessage).not.toHaveBeenCalled()
      await flushPromises()
      expect(sentTypes()[0]).toBe('node.status')
      expect(fake.permissions.request.mock.invocationCallOrder[0])
        .toBeLessThan(fake.runtime.sendMessage.mock.invocationCallOrder[0])
      expect(find(wrapper, 'grant').exists()).toBe(false)
    })

    it('shows the login form once access is granted, and the account after login', async () => {
      const wrapper = await mountDenied()
      await find(wrapper, 'grant-access').trigger('click')
      await flushPromises()
      expect(wrapper.find('form').exists()).toBe(true)
      await logIn(wrapper)
      expect(find(wrapper, 'account').text()).toContain('Alice')
      expect(find(wrapper, 'account').text()).toContain(NODE)
      expect(wrapper.find('form').exists()).toBe(false)
    })

    it('stays when access is denied again', async () => {
      fake.state.grantOnRequest = false
      const wrapper = await mountDenied()
      await find(wrapper, 'grant-access').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'grant').exists()).toBe(true)
      expect(find(wrapper, 'node-error').exists()).toBe(false)
    })

    it('shows a rejected request and refreshes the status anyway', async () => {
      fake.permissions.request.mockRejectedValueOnce(new Error('needs a user gesture'))
      const wrapper = await mountDenied()
      await find(wrapper, 'grant-access').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'node-error').text()).toBe('needs a user gesture')
      expect(sentTypes()).toEqual(['node.status'])
      expect(find(wrapper, 'grant').exists()).toBe(true)
    })

    it('saves an edited node when granting access to it', async () => {
      fake.state.grantOnRequest = false
      const wrapper = await mountDenied()
      await typeNode(wrapper, 'other.example/path')
      find(wrapper, 'grant-access').trigger('click')
      expect(fake.permissions.request).toHaveBeenCalledWith({ origins: ['https://other.example/*'] })
      expect(fake.runtime.sendMessage).not.toHaveBeenCalled()
      await flushPromises()
      expect(sentTypes()[0]).toBe('node.set')
      expect(fake.state.storage[KEYS.nodeUrl]).toBe('https://other.example')
      expect(find(wrapper, 'node-input').element.value).toBe('https://other.example')
    })

    it('rejects an invalid edited node without asking', async () => {
      const wrapper = await mountDenied()
      await typeNode(wrapper, 'ftp://x')
      await find(wrapper, 'grant-access').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'node-error').text()).toBe(INVALID)
      expect(fake.permissions.request).not.toHaveBeenCalled()
      expect(fake.runtime.sendMessage).not.toHaveBeenCalled()
    })

    it('grants once on a double-click', async () => {
      const wrapper = await mountDenied()
      const button = find(wrapper, 'grant-access')
      button.trigger('click')
      button.trigger('click')
      await flushPromises()
      expect(fake.permissions.request).toHaveBeenCalledTimes(1)
    })
  })

  describe('login', () => {
    it('shows the login form with access granted, and the account after login', async () => {
      saveNode()
      grant()
      const wrapper = await mountOptions()
      expect(wrapper.find('form').exists()).toBe(true)
      expect(find(wrapper, 'account').exists()).toBe(false)
      await logIn(wrapper)
      expect(find(wrapper, 'account').text()).toContain('Alice')
      expect(find(wrapper, 'account').text()).toContain(NODE)
    })

    it('shows Grant access after an origin error', async () => {
      saveNode()
      grant()
      server.use(http.post(NODE + '/api/account/login', () =>
        HttpResponse.json({ error: 'cross-origin operator requests are not allowed' }, { status: 403 })))
      const wrapper = await mountOptions()
      expect(find(wrapper, 'grant').exists()).toBe(false)
      await wrapper.find('input[name="login_name"]').setValue('alice')
      await wrapper.find('input[name="password"]').setValue('x')
      await wrapper.find('form').trigger('submit')
      await vi.waitFor(() => expect(find(wrapper, 'grant').exists()).toBe(true))
      expect(find(wrapper, 'grant').text()).toContain('cross-origin operator requests are not allowed')
    })

    it('logs out to the login form', async () => {
      saveNode()
      grant()
      const wrapper = await mountOptions()
      await logIn(wrapper)
      const logout = vi.spyOn(useSessionStore(), 'logout')
      await find(wrapper, 'logout').trigger('click')
      await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
      expect(logout).toHaveBeenCalledTimes(1)
      expect(useSessionStore().status).toBe('anonymous')
    })

    it('logs out once on a double-click', async () => {
      saveNode()
      grant()
      const wrapper = await mountOptions()
      await logIn(wrapper)
      const logout = vi.spyOn(useSessionStore(), 'logout')
      const button = find(wrapper, 'logout')
      button.trigger('click')
      button.trigger('click')
      await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
      expect(logout).toHaveBeenCalledTimes(1)
    })
  })

  it('is titled as the browser extension\'s options', async () => {
    const wrapper = await mountOptions()
    expect(wrapper.find('.text-h5').text()).toBe('Browser extension options')
  })

  it('groups the node, the account and the defaults into headed cards', async () => {
    fake.state.grantOnRequest = false
    const wrapper = await mountOptions()
    await typeNode(wrapper, NODE)
    await find(wrapper, 'save').trigger('click')
    await flushPromises()
    const heading = (card) => card.find('.text-subtitle1').text()
    const node = find(wrapper, 'node-card')
    expect(node.classes()).toEqual(expect.arrayContaining(['q-card', 'q-card--flat', 'q-card--bordered']))
    expect(heading(node)).toBe('Home node')
    for (const name of ['node-input', 'save', 'grant', 'grant-access']) expect(find(node, name).exists()).toBe(true)
    const account = find(wrapper, 'account-card')
    expect(heading(account)).toBe('Account')
    expect(account.find('form').exists()).toBe(true)
    const defaults = find(wrapper, 'defaults-card')
    expect(heading(defaults)).toBe('Defaults')
    expect(defaults.findAllComponents(QSelect)).toHaveLength(2)
    for (const card of [node, account, defaults]) expect(card.find('.q-card__section').classes()).toContain('jot-stack')
    expect(wrapper.find('.q-gutter-sm, .q-gutter-xs, .q-gutter-lg').exists()).toBe(false)
  })

  it('shows the signed-in account and Log out in the account card', async () => {
    saveNode()
    grant()
    const wrapper = await mountOptions()
    await logIn(wrapper)
    const account = find(wrapper, 'account-card')
    expect(find(account, 'account').text()).toContain('Alice')
    expect(find(account, 'logout').exists()).toBe(true)
    expect(account.find('form').exists()).toBe(false)
  })

  it('offers the default tier and domain', async () => {
    const wrapper = await mountOptions()
    const settings = useSettingsStore()
    const [tier, domain] = wrapper.findAllComponents(QSelect)
    expect(tier.props('modelValue')).toBe('local')
    expect(domain.props('modelValue')).toBe('cognicism')
    tier.vm.$emit('update:modelValue', 'private')
    domain.vm.$emit('update:modelValue', 'art')
    await flushPromises()
    expect(settings.defaultTier).toBe('private')
    expect(settings.defaultDomain).toBe('art')
  })

  describe('Open Jot in', () => {
    it('is not offered where the browser has no side panel', async () => {
      const wrapper = await mountOptions()
      expect(find(wrapper, 'open-in-card').exists()).toBe(false)
    })

    it('chooses between the side panel and a new tab, and remembers it', async () => {
      fake.sidePanel = { open: vi.fn(), setOptions: vi.fn() }
      const wrapper = await mountOptions()
      const card = find(wrapper, 'open-in-card')
      expect(card.find('.text-subtitle1').text()).toBe('Open Jot in')
      const buttons = card.findAll('button')
      expect(buttons.map((b) => b.text())).toEqual(['Side panel', 'New tab'])
      await buttons[1].trigger('click')
      await flushPromises()
      expect(useSettingsStore().openIn).toBe('tab')
      expect(fake.state.storage[KEYS.settings]).toMatchObject({ openIn: 'tab' })
    })
  })
})

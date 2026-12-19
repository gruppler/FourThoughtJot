import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { http, HttpResponse } from 'msw'
import { server } from '../../msw/server.js'
import { rhizome } from '../../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminNodePage, { REFRESH_MS } from 'src/pages/admin/AdminNodePage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const FEED = { listening: 3, accounts: 2, limit: 48, per_account: 4, peak: 5, refused: 0, threads: 64, reserved_threads: 16 }

async function mountAdmin (path = '/admin/node') {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/node', component: AdminNodePage }])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

describe('AdminNodePage', () => {
  it('shows the node, and saves its name', async () => {
    const { wrapper } = await mountAdmin()
    const name = find(wrapper, 'admin-node-name')
    expect(name.element.value).toBe('Home')
    expect(find(wrapper, 'admin-iris-name').element.value).toBe('Iris')
    expect(find(wrapper, 'admin-address').text()).toContain('home.test:4445')
    expect(find(wrapper, 'admin-node-name-save').attributes('disabled')).toBeDefined()
    await name.setValue('Hearth')
    await find(wrapper, 'admin-node-name-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.name).toBe('Hearth'))
  })

  it('hides the live feed card on a node that does not report listeners', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-feed').exists()).toBe(false)
  })

  it('shows the live feed listeners, and keeps the limit within the server\'s threads', async () => {
    rhizome.state.nodeSettings.feed = { ...FEED }
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-feed-usage').text()).toBe('3 of 48 listening, by 2 accounts')
    expect(find(wrapper, 'admin-feed').text()).toContain('Peak 5 · 0 turned away since the server started · 64 server threads')
    expect(find(wrapper, 'admin-feed-warning').exists()).toBe(false)
    const limit = find(wrapper, 'admin-feed-limit')
    expect(limit.attributes('max')).toBe('48')
    await limit.setValue('30')
    await find(wrapper, 'admin-feed-limit-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.feed.limit).toBe(30))
    // The node refuses more than its threads allow, and the page shows its limit again.
    await limit.setValue('60')
    await find(wrapper, 'admin-feed-limit-save').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toContain('the limit can be at most 48'))
    expect(rhizome.state.nodeSettings.feed.limit).toBe(30)
  })

  it('warns once pages are turned away, or use nears the limit', async () => {
    rhizome.state.nodeSettings.feed = { ...FEED, peak: 40 }
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-feed-warning').text()).toBe('Use has come near the limit.')
    // Dark text on the yellow, in dark mode too, as Feed and Chat do.
    expect(find(wrapper, 'admin-feed-warning').classes()).toEqual(expect.arrayContaining(['bg-warning', 'text-dark']))
    rhizome.state.nodeSettings.feed = { ...FEED, refused: 2 }
    await wrapper.unmount()
    const again = await mountAdmin()
    expect(find(again.wrapper, 'admin-feed-warning').text()).toContain('Pages have been turned away')
  })

  it('copies the address for the scope chosen', async () => {
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-copy-local_network').trigger('click')
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('192.168.1.2:4445'))
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toContain('Connection address copied'))
    await find(wrapper, 'admin-copy-same_computer').trigger('click')
    await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('127.0.0.1:4445'))
  })

  it('saves the shared-link address and the push contact', async () => {
    const { wrapper } = await mountAdmin()
    const url = find(wrapper, 'admin-app-url')
    expect(find(wrapper, 'admin-app-url-save').attributes('disabled')).toBeDefined()
    await url.setValue('https://jot.home.test')
    await find(wrapper, 'admin-app-url-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.app_url).toBe('https://jot.home.test'))
    // Empty is allowed: it takes the address back.
    await url.setValue('')
    await find(wrapper, 'admin-app-url-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.app_url).toBe(''))

    const contact = find(wrapper, 'admin-push-contact')
    expect(contact.attributes('placeholder')).toBe('mailto:ops@home.test')
    await contact.setValue('mailto:me@home.test')
    await find(wrapper, 'admin-push-contact-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.web_push_contact.saved).toBe('mailto:me@home.test'))
  })

  it('shows the address and contact as the node saved them, with nothing left to save', async () => {
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-app-url').setValue('https://jot.home.test/')
    await find(wrapper, 'admin-app-url-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.app_url).toBe('https://jot.home.test'))
    await vi.waitFor(() => expect(find(wrapper, 'admin-app-url').element.value).toBe('https://jot.home.test'))
    expect(find(wrapper, 'admin-app-url-save').attributes('disabled')).toBeDefined()

    await find(wrapper, 'admin-push-contact').setValue('me@home.test')
    await find(wrapper, 'admin-push-contact-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.web_push_contact.saved).toBe('mailto:me@home.test'))
    await vi.waitFor(() => expect(find(wrapper, 'admin-push-contact').element.value).toBe('mailto:me@home.test'))
    expect(find(wrapper, 'admin-push-contact-save').attributes('disabled')).toBeDefined()
  })

  describe('software', () => {
    const READY = { version: '1.0.0', latest: 'v1.1.0', update_available: true, can_apply: true, blockers: [], last_result: { ok: true, target: 'v1.0.0', finished_at: '2026-01-01T00:00:00Z' } }
    const confirmButton = () => document.body.querySelector('[data-test="admin-update-confirm"]')

    it('hides Software where the node cannot update itself', async () => {
      rhizome.state.updateStatus = null
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-software').exists()).toBe(false)
    })

    it('says when the node is up to date, and checks again', async () => {
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-software').text()).toContain('Version 1.0.0')
      expect(find(wrapper, 'admin-software').text()).toContain('Up to date')
      expect(find(wrapper, 'admin-update-apply').exists()).toBe(false)
      rhizome.state.updateStatus = READY
      await find(wrapper, 'admin-update-check').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'admin-software').text()).toContain('Version v1.1.0 is ready'))
    })

    it('offers an update, and asks before applying it', async () => {
      rhizome.state.updateStatus = { ...READY, blockers: [] }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-software').text()).toContain('Version v1.1.0 is ready')
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      expect(rhizome.state.updateApplied).toEqual([])
      expect(document.body.querySelector('[data-test="admin-update-switch"]')).toBeNull()
      confirmButton().click()
      await vi.waitFor(() => expect(rhizome.state.updateApplied).toEqual([{ target: 'v1.1.0', confirm_release_switch: false }]))
      await vi.waitFor(() => expect(find(wrapper, 'admin-software').text()).toContain('Restarting…'))
    })

    it('lists what blocks an update, and asks to confirm a switch to a managed release', async () => {
      rhizome.state.updateStatus = { ...READY, can_apply: false, blockers: ['local changes in the checkout'] }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-update-apply').attributes('disabled')).toBeDefined()
      expect(find(wrapper, 'admin-software').text()).toContain('local changes in the checkout')
      await wrapper.unmount()

      rhizome.state.updateStatus = { ...READY, managed_transition: true }
      const again = await mountAdmin()
      await find(again.wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="admin-update-switch"]')).not.toBeNull())
      expect(confirmButton().hasAttribute('disabled') || confirmButton().classList.contains('disabled')).toBe(true)
      document.body.querySelector('[data-test="admin-update-switch"]').click()
      await vi.waitFor(() => expect(confirmButton().classList.contains('disabled')).toBe(false))
      confirmButton().click()
      await vi.waitFor(() => expect(rhizome.state.updateApplied).toEqual([{ target: 'v1.1.0', confirm_release_switch: true }]))
    })

    it('shows why the node refused an update, and offers it again', async () => {
      const error = 'an agent run or write request is in progress; try again when it finishes'
      rhizome.state.updateStatus = { ...READY }
      rhizome.state.updateApply = { status: 409, body: { error, status: { ...READY } } }
      const { wrapper } = await mountAdmin()
      const reads = vi.spyOn(useRhizome(), 'updateStatus')
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      confirmButton().click()
      await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toContain(error))
      expect(find(wrapper, 'admin-update-apply').attributes('disabled')).toBeUndefined()
      expect(find(wrapper, 'admin-software').text()).not.toContain('Restarting…')
      reads.mockClear()
      await vi.advanceTimersByTimeAsync(10000)
      expect(reads).not.toHaveBeenCalled()
    })

    it('reloads once the node comes back on the new version', async () => {
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
      rhizome.state.updateStatus = { ...READY }
      const { wrapper } = await mountAdmin()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      confirmButton().click()
      await vi.waitFor(() => expect(find(wrapper, 'admin-software').text()).toContain('Restarting…'))
      await vi.advanceTimersByTimeAsync(3000)
      expect(reload).not.toHaveBeenCalled()
      rhizome.state.updateStatus = { ...READY, version: '1.1.0', update_available: false }
      await vi.advanceTimersByTimeAsync(3000)
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    })

    it('reloads when the update was rolled back, the version unchanged', async () => {
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
      rhizome.state.updateStatus = { ...READY }
      const { wrapper } = await mountAdmin()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      confirmButton().click()
      await vi.waitFor(() => expect(find(wrapper, 'admin-software').text()).toContain('Restarting…'))
      await vi.advanceTimersByTimeAsync(3000)
      expect(reload).not.toHaveBeenCalled()
      rhizome.state.updateStatus = { ...READY, last_result: { ok: false, target: 'v1.1.0', rolled_back: true, finished_at: '2026-02-01T00:00:00Z' } }
      await vi.advanceTimersByTimeAsync(3000)
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    })

    it('gives up waiting after two minutes', async () => {
      rhizome.state.updateStatus = { ...READY }
      const { wrapper } = await mountAdmin()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      confirmButton().click()
      await vi.waitFor(() => expect(find(wrapper, 'admin-software').text()).toContain('Restarting…'))
      await vi.advanceTimersByTimeAsync(121000)
      await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toContain('The node has not come back yet'))
    })

    it('says why the node could not check for updates, and keeps what it showed', async () => {
      const { wrapper } = await mountAdmin()
      server.use(http.post('*/api/admin/update/check', () => HttpResponse.json({ error: 'GitHub is unavailable' }, { status: 502 })))
      await find(wrapper, 'admin-update-check').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toBe('GitHub is unavailable'))
      expect(find(wrapper, 'admin-software').text()).toContain('Up to date')
    })

    it('closes the update question on Cancel without updating', async () => {
      rhizome.state.updateStatus = { ...READY }
      const { wrapper } = await mountAdmin()
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      const cancel = [...document.body.querySelectorAll('.q-dialog button')].find((b) => b.textContent === 'Cancel')
      cancel.click()
      await vi.waitFor(() => expect(confirmButton()).toBeNull())
      expect(rhizome.state.updateApplied).toEqual([])
    })

    it('waits for the version it asked for when the node names no target, from a node with no past result', async () => {
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
      rhizome.state.updateStatus = { version: '1.0.0', latest: 'v1.1.0', update_available: true, can_apply: true }
      rhizome.state.updateApply = { status: 202, body: { status: 'restarting' } }
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-update-blockers').exists()).toBe(false)
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await find(wrapper, 'admin-update-apply').trigger('click')
      await vi.waitFor(() => expect(confirmButton()).not.toBeNull())
      confirmButton().click()
      await vi.waitFor(() => expect(find(wrapper, 'admin-software').text()).toContain('Restarting…'))
      await vi.advanceTimersByTimeAsync(3000)
      expect(reload).not.toHaveBeenCalled()
      rhizome.state.updateStatus = { version: '1.1.0', latest: 'v1.1.0', update_available: false, can_apply: true }
      await vi.advanceTimersByTimeAsync(3000)
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    })
  })

  it('says so when the node will not show its settings', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const router = memoryRouter([{ path: '/admin/node', component: AdminNodePage }])
    await router.push('/admin/node')
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
    await flushPromises()
    expect(find(wrapper, 'admin-error').text()).toBe('administrator access required')
  })

  it('opens at the live feed card when linked to it', async () => {
    rhizome.state.nodeSettings.feed = { ...FEED }
    const scrolled = vi.fn()
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function () { scrolled(this.id) })
    await mountAdmin('/admin/node#listeners')
    await vi.waitFor(() => expect(scrolled).toHaveBeenCalledWith('listeners'))
  })

  it('saves the name Iris goes by here', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-iris-name-save').attributes('disabled')).toBeDefined()
    await find(wrapper, 'admin-iris-name').setValue('  Sage  ')
    await find(wrapper, 'admin-iris-name-save').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.nodeSettings.iris_name).toBe('Sage'))
    await vi.waitFor(() => expect(find(wrapper, 'admin-iris-name-save').attributes('disabled')).toBeDefined())
  })

  it('shows empty fields for what a node leaves out, and keeps edits while following the rest', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const contact = { default: 'mailto:ops@home.test' }
    rhizome.state.nodeSettings = { name: 'Home', iris_name: 'Iris', addresses: [], web_push_contact: contact, feed: { ...FEED, threads: null } }
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-app-url').element.value).toBe('')
    expect(find(wrapper, 'admin-push-contact').element.value).toBe('')
    expect(find(wrapper, 'admin-address').exists()).toBe(false)
    expect(find(wrapper, 'admin-app-url-save').attributes('disabled')).toBeDefined()
    expect(find(wrapper, 'admin-push-contact-save').attributes('disabled')).toBeDefined()
    // Without the server's threads there is no most to name.
    expect(find(wrapper, 'admin-feed-limit').attributes('max')).toBeUndefined()
    expect(find(wrapper, 'admin-feed').text()).not.toContain('At most')
    expect(find(wrapper, 'admin-feed').text()).not.toContain('server threads')
    const refresh = async (settings) => {
      rhizome.state.nodeSettings = settings
      vi.advanceTimersByTime(REFRESH_MS)
      await flushPromises()
    }
    await find(wrapper, 'admin-iris-name').setValue('Sage')
    await refresh({ iris_name: 'Rowan', app_url: 'https://jot.home.test', addresses: [], web_push_contact: { ...contact, saved: 'mailto:me@home.test' } })
    expect(find(wrapper, 'admin-node-name').element.value).toBe('')
    expect(find(wrapper, 'admin-iris-name').element.value).toBe('Sage')
    expect(find(wrapper, 'admin-app-url').element.value).toBe('https://jot.home.test')
    expect(find(wrapper, 'admin-push-contact').element.value).toBe('mailto:me@home.test')
    // Put back as the node has it, the field follows the node again.
    await find(wrapper, 'admin-iris-name').setValue('Rowan')
    await refresh({ addresses: [] })
    expect(find(wrapper, 'admin-node-name').element.value).toBe('')
    expect(find(wrapper, 'admin-iris-name').element.value).toBe('')
    expect(find(wrapper, 'admin-app-url').element.value).toBe('')
    expect(find(wrapper, 'admin-push').exists()).toBe(false)
  })

  it('shows the address and contact empty when the node answers a save without them', async () => {
    const { wrapper } = await mountAdmin()
    const { app_url: _url, web_push_contact: _contact, ...rest } = rhizome.state.nodeSettings
    server.use(http.post('*/api/rhizome/v1/settings', () => HttpResponse.json(rest)))
    await find(wrapper, 'admin-app-url').setValue('https://jot.home.test')
    await find(wrapper, 'admin-app-url-save').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toBe('Saved'))
    expect(find(wrapper, 'admin-app-url').element.value).toBe('')
    rhizome.state.nodeSettings = { ...rhizome.state.nodeSettings }
    wrapper.unmount()
    server.resetHandlers()
    const again = await mountAdmin()
    server.use(http.post('*/api/rhizome/v1/settings', () => HttpResponse.json({ ...rest, web_push_contact: { default: 'mailto:ops@home.test' } })))
    await find(again.wrapper, 'admin-push-contact').setValue('me@home.test')
    await find(again.wrapper, 'admin-push-contact-save').trigger('click')
    await vi.waitFor(() => expect(find(again.wrapper, 'admin-status').text()).toBe('Saved'))
    expect(find(again.wrapper, 'admin-push-contact').element.value).toBe('')
  })

  it('says the settings could not be read when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'nodeSettings').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe("This node's settings could not be read.")
  })

  it('says so when the node has no address to share for the scope chosen', async () => {
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    server.use(http.post('*/api/rhizome/v1/settings', () => HttpResponse.json({ ...rhizome.state.nodeSettings, addresses: [] })))
    const { wrapper } = await mountAdmin()
    await find(wrapper, 'admin-copy-internet').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toBe('The node has no address to share.'))
    expect(writeText).not.toHaveBeenCalled()
    expect(find(wrapper, 'admin-address').text()).toContain('home.test:4445')
  })

  it('reads again every few seconds only while visible and nothing is under way', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const reads = vi.spyOn(useRhizome(), 'nodeSettings')
    const { wrapper } = await mountAdmin()
    expect(reads).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(REFRESH_MS)
    await flushPromises()
    expect(reads).toHaveBeenCalledTimes(2)
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    vi.advanceTimersByTime(REFRESH_MS)
    delete document.visibilityState
    expect(reads).toHaveBeenCalledTimes(2)
    let finish
    vi.spyOn(useRhizome(), 'saveNodeSettings').mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    await find(wrapper, 'admin-node-name').setValue('Hearth')
    await find(wrapper, 'admin-node-name-save').trigger('click')
    vi.advanceTimersByTime(REFRESH_MS)
    expect(reads).toHaveBeenCalledTimes(2)
    finish({ ...rhizome.state.nodeSettings, name: 'Hearth' })
    await vi.waitFor(() => expect(find(wrapper, 'admin-status').text()).toBe('Saved'))
  })
})

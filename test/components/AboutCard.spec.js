import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { resetAppUpdate, state, watchForUpdates } from 'src/services/app-update.js'
import { APP_VERSION } from 'src/utils/changelog.js'
import AboutCard from 'src/components/AboutCard.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  resetAppUpdate()
  return resetApp()
})

async function mountCard () {
  const router = memoryRouter([{ path: '/settings', component: AboutCard }])
  await router.push('/settings')
  const wrapper = mount(AboutCard, { global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

async function check (wrapper) {
  await find(wrapper, 'check-updates').trigger('click')
  await flushPromises()
  return find(wrapper, 'update-message')
}

describe('AboutCard', () => {
  it('shows the running version', async () => {
    const { wrapper } = await mountCard()
    expect(find(wrapper, 'app-version').text()).toBe(`FourThought Jot ${APP_VERSION}`)
  })

  it("opens What's new", async () => {
    const { router, wrapper } = await mountCard()
    await find(wrapper, 'open-whats-new').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.hash).toBe('#whats-new')
  })

  it('turns What\'s new after an update off and on', async () => {
    const { wrapper } = await mountCard()
    const toggle = wrapper.findComponent('[data-test="whats-new-after-update"]')
    expect(toggle.props('modelValue')).toBe(true)
    toggle.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(useSettingsStore().whatsNewAfterUpdate).toBe(false)
  })

  it('offers Check for updates only where a service worker is registered', async () => {
    const { wrapper } = await mountCard()
    expect(find(wrapper, 'check-updates').exists()).toBe(false)
    watchForUpdates({ update: vi.fn().mockResolvedValue(), waiting: null })
    await flushPromises()
    expect(find(wrapper, 'check-updates').exists()).toBe(true)
  })

  it('turns automatic updates off, where a service worker is registered', async () => {
    const { wrapper } = await mountCard()
    expect(find(wrapper, 'auto-update').exists()).toBe(false)
    watchForUpdates({ update: vi.fn().mockResolvedValue(), waiting: null })
    await flushPromises()
    const toggle = wrapper.findComponent('[data-test="auto-update"]')
    expect(toggle.props('modelValue')).toBe(true)
    toggle.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(useSettingsStore().autoUpdate).toBe(false)
  })

  it('says when this is the latest version', async () => {
    const { wrapper } = await mountCard()
    watchForUpdates({ update: vi.fn().mockResolvedValue(), waiting: null })
    await flushPromises()
    const message = await check(wrapper)
    expect(message.text()).toBe('You have the latest version.')
    expect(message.classes()).not.toContain('text-negative')
  })

  it('says a new version is ready, which the layout offers to reload into', async () => {
    // Long after the page loaded, so the version waits for Reload.
    vi.spyOn(performance, 'now').mockReturnValue(60000)
    const { wrapper } = await mountCard()
    watchForUpdates({ update: vi.fn().mockResolvedValue(), waiting: { postMessage: vi.fn() } })
    await flushPromises()
    expect((await check(wrapper)).text()).toBe('A new version is ready.')
    expect(state.ready).toBe(true)
  })

  it('says when the check fails', async () => {
    const { wrapper } = await mountCard()
    watchForUpdates({ update: vi.fn().mockRejectedValue(new Error('offline')), waiting: null })
    await flushPromises()
    const message = await check(wrapper)
    expect(message.text()).toMatch(/Could not check for updates/)
    expect(message.classes()).toContain('text-negative')
  })
})

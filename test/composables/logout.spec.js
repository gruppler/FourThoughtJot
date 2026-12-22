import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { PUSH_FORGET_MS, useLogout } from 'src/composables/logout.js'

const Page = defineComponent({ setup: () => useLogout(), render: () => h('div') })

async function mountPage () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/', component: Page },
    { path: '/login', component: { render: () => h('p', 'login') } }
  ])
  await router.push('/')
  const wrapper = mount(Page, { global: { plugins: plugins(router) } })
  return { router, page: wrapper.vm }
}

// A browser with push, whose subscription is `subscription` (or never comes, for a stalled push service).
function withPush (getSubscription) {
  vi.stubGlobal('PushManager', function PushManager () {})
  vi.stubGlobal('Notification', { permission: 'granted' })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ pushManager: { getSubscription } }) }
  })
}

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(async () => {
  vi.unstubAllGlobals()
  delete navigator.serviceWorker
  await resetApp()
})

describe('useLogout', () => {
  it("ends this browser's push subscription on the node and here, then goes to login", async () => {
    const subscription = { endpoint: 'https://push.example/sub/1', unsubscribe: vi.fn(async () => true) }
    withPush(async () => subscription)
    const { router, page } = await mountPage()
    rhizome.state.pushSubscriptions['spk-alice'] = [{ endpoint: subscription.endpoint }, { endpoint: 'https://push.example/other' }]
    await page.logout()
    expect(rhizome.state.pushSubscriptions['spk-alice']).toEqual([{ endpoint: 'https://push.example/other' }])
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe('/login')
    expect(useSessionStore().account).toBeNull()
  })

  it('still logs out when ending the push subscription fails', async () => {
    withPush(async () => ({ endpoint: 'https://push.example/sub/1', unsubscribe: async () => { throw new Error('gone') } }))
    const { router, page } = await mountPage()
    await page.logout()
    expect(router.currentRoute.value.path).toBe('/login')
    expect(page.loggingOut).toBe(false)
  })

  it('stops waiting on a push service that never answers', async () => {
    withPush(() => new Promise(() => {}))
    const { router, page } = await mountPage()
    // Holds the logout's wait on push until the test lets it end.
    const realTimeout = globalThis.setTimeout
    let giveUp = null
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...args) => {
      if (ms !== PUSH_FORGET_MS) return realTimeout(fn, ms, ...args)
      giveUp = fn
      return 0
    })
    const done = page.logout()
    await vi.waitFor(() => expect(giveUp).toBeTypeOf('function'))
    await new Promise((resolve) => realTimeout(resolve, 20))
    expect(page.loggingOut).toBe(true)
    expect(router.currentRoute.value.path).toBe('/')
    giveUp()
    await done
    expect(router.currentRoute.value.path).toBe('/login')
    expect(page.loggingOut).toBe(false)
  })

  it('logs out once when asked again while logging out', async () => {
    const { router, page } = await mountPage()
    const logout = vi.spyOn(useSessionStore(), 'logout')
    const first = page.logout()
    await page.logout()
    await first
    expect(logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('tells login when only this browser was logged out, but not when the node had already ended it', async () => {
    server.use(...rhizome({ 'POST /api/account/logout': () => HttpResponse.error() }))
    const first = await mountPage()
    await first.page.logout()
    expect(first.router.currentRoute.value.query).toEqual({ notice: 'local-logout' })

    server.use(...rhizome({ 'POST /api/account/logout': () => HttpResponse.json({ error: 'not logged in' }, { status: 401 }) }))
    const second = await mountPage()
    await second.page.logout()
    expect(second.router.currentRoute.value.fullPath).toBe('/login')
  })
})

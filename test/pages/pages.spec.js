import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useSessionStore } from 'src/stores/session.js'
import LoginPage, { safeNext } from 'src/pages/LoginPage.vue'
import FeedPage from 'src/pages/FeedPage.vue'
import ThreadPage from 'src/pages/ThreadPage.vue'
import ComposePage from 'src/pages/ComposePage.vue'
import PopupPage from 'src/pages/PopupPage.vue'
import OptionsPage from 'src/pages/OptionsPage.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const Stub = { name: 'Stub', render: () => null }

async function mountLogin (path) {
  const router = memoryRouter([
    { path: '/login', component: LoginPage },
    { path: '/:rest(.*)*', component: Stub }
  ])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

/** Logs in through the form and waits for the page to leave `/login`. */
async function logIn (router, wrapper) {
  await wrapper.find('input[name="login_name"]').setValue('alice')
  await wrapper.find('input[name="password"]').setValue('correct horse battery')
  await wrapper.find('form').trigger('submit')
  await vi.waitFor(() => expect(router.currentRoute.value.path).not.toBe('/login'))
}

describe('LoginPage', () => {
  it('returns to next after logging in', async () => {
    const { router, wrapper } = await mountLogin('/login?next=%2Ft%2F5%3Fpeer%3Dx')
    expect(wrapper.text()).toContain('Log In')
    await logIn(router, wrapper)
    expect(router.currentRoute.value.fullPath).toBe('/t/5?peer=x')
  })

  it('goes home without next', async () => {
    const { router, wrapper } = await mountLogin('/login')
    await logIn(router, wrapper)
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('goes home instead of to another site', async () => {
    const { router, wrapper } = await mountLogin('/login?next=%2F%2Fevil.example%2Fx')
    await logIn(router, wrapper)
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('replaces the login entry in history', async () => {
    const { router, wrapper } = await mountLogin('/login?next=%2Fcompose')
    const replace = vi.spyOn(router, 'replace')
    const push = vi.spyOn(router, 'push')
    await logIn(router, wrapper)
    expect(replace).toHaveBeenCalledWith('/compose')
    expect(push).not.toHaveBeenCalled()
  })

  it('says when the logout only ended the local session', async () => {
    const { wrapper } = await mountLogin('/login?notice=local-logout')
    expect(wrapper.find('[data-test="notice"]').text()).toBe('Logged out on this device only')
  })

  it.each(['/login', '/login?notice=other'])('shows no notice at %s', async (path) => {
    const { wrapper } = await mountLogin(path)
    expect(wrapper.find('[data-test="notice"]').exists()).toBe(false)
  })

  it('goes home instead of back to login', async () => {
    const { router, wrapper } = await mountLogin('/login?next=%2Flogin%3Fnext%3D%252Fcompose')
    await logIn(router, wrapper)
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  describe('access-needed', () => {
    async function denyAccess (mode) {
      vi.stubEnv('MODE', mode)
      const login = vi.spyOn(useSessionStore(), 'login')
        .mockRejectedValue(new RhizomeError('permission', { message: 'Grant access' }))
      const { router, wrapper } = await mountLogin('/login?next=%2Fcompose')
      await wrapper.find('input[name="login_name"]').setValue('alice')
      await wrapper.find('input[name="password"]').setValue('x')
      await wrapper.find('form').trigger('submit')
      await vi.waitFor(() => expect(login).toHaveBeenCalled())
      await flushPromises()
      return router
    }

    it('opens Options in the extension', async () => {
      const router = await denyAccess('bex')
      expect(router.currentRoute.value.path).toBe('/options')
    })

    it('stays on login elsewhere', async () => {
      const router = await denyAccess('spa')
      expect(router.currentRoute.value.fullPath).toBe('/login?next=%2Fcompose')
    })
  })
})

describe('safeNext', () => {
  it.each([
    ['/t/5?peer=x', '/t/5?peer=x'],
    ['/', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example/', '/'],
    ['javascript:alert(1)', '/'],
    ['/login', '/'],
    ['/login?next=%2Fcompose', '/'],
    ['', '/'],
    [undefined, '/'],
    [null, '/'],
    [['/a', '/b'], '/']
  ])('%j → %s', (next, expected) => {
    expect(safeNext(next)).toBe(expected)
  })
})

describe('placeholder pages', () => {
  it.each([
    [FeedPage, 'Feed'],
    [ThreadPage, 'Thread'],
    [ComposePage, 'Compose'],
    [PopupPage, 'FourThought Jot'],
    [OptionsPage, 'Options']
  ])('%#: renders its title', (Page, title) => {
    const wrapper = mount(Page, { global: { plugins: plugins() } })
    expect(wrapper.text()).toBe(title)
  })
})

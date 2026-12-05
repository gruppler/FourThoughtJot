import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { getActivePinia } from 'pinia'
import { rhizome } from './msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from './helpers/app.js'
import { authGuard } from 'src/router/index.js'
import { useMainStore } from 'src/stores/main.js'
import { useSessionStore } from 'src/stores/session.js'
import createStore from 'src/stores/index.js'
import App from 'src/App.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const Home = { name: 'Home', render: () => h('p', { class: 'home' }, 'home') }
const Login = { name: 'Login', render: () => h('p', { class: 'login' }, 'login') }

async function mountApp () {
  rhizome.signIn('alice')
  const router = memoryRouter([
    { path: '/', component: Home, meta: { auth: true } },
    { path: '/login', component: Login }
  ])
  router.beforeEach(authGuard)
  const wrapper = mount(App, { global: { plugins: plugins(router) } })
  return { router, wrapper }
}

describe('App', () => {
  it('shows a spinner until the session is known, then the route', async () => {
    const { router, wrapper } = await mountApp()
    expect(wrapper.find('.q-spinner').exists()).toBe(true)
    expect(useSessionStore().status).toBe('unknown')
    await router.push('/')
    await flushPromises()
    expect(wrapper.find('.q-spinner').exists()).toBe(false)
    expect(wrapper.find('.home').exists()).toBe(true)
  })

  it('goes to login when the session expires on an auth route', async () => {
    const { router, wrapper } = await mountApp()
    await router.push('/')
    await flushPromises()
    useSessionStore().expire()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(router.currentRoute.value.query).toEqual({ next: '/' })
    await flushPromises()
    expect(wrapper.find('.login').exists()).toBe(true)
  })

  it('swallows a rejected init', async () => {
    const init = vi.spyOn(useSessionStore(), 'init').mockRejectedValue(new Error('storage gone'))
    const router = memoryRouter([{ path: '/', component: Home }])
    mount(App, { global: { plugins: plugins(router) } })
    await flushPromises()
    expect(init).toHaveBeenCalledTimes(1)
  })

  it('follows the dark mode setting and maps icons', async () => {
    const { wrapper } = await mountApp()
    const $q = wrapper.vm.$q
    useMainStore().dark = true
    await flushPromises()
    expect($q.dark.isActive).toBe(true)
    useMainStore().dark = false
    await flushPromises()
    expect($q.dark.isActive).toBe(false)
    expect($q.iconMapFn('add')).toEqual({ icon: 'mdi-plus' })
    expect($q.iconMapFn('no-such-icon')).toBeUndefined()
  })
})

describe('stores/index', () => {
  it('creates a Pinia instance', () => {
    const pinia = createStore()
    expect(pinia).not.toBe(getActivePinia())
    expect(pinia.state.value).toEqual({})
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { memoryRouter, plugins, resetApp } from '../helpers/app.js'
import NotFoundPage from 'src/pages/NotFoundPage.vue'

installQuasarPlugin()

afterEach(resetApp)

const Home = { name: 'Home', render: () => h('p', { class: 'home' }, 'home') }

async function mountAt (path) {
  const router = memoryRouter([
    { path: '/', component: Home },
    { path: '/:catchAll(.*)*', component: NotFoundPage }
  ])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

describe('NotFoundPage', () => {
  it('says the page was not found', async () => {
    const { wrapper } = await mountAt('/no/such/page')
    expect(wrapper.find('[data-test="not-found"]').text()).toBe('Page not found')
  })

  it('links to /', async () => {
    const { router, wrapper } = await mountAt('/no/such/page')
    const home = wrapper.find('[data-test="home"]')
    expect(home.attributes('href')).toBe('/')
    expect(home.text()).toBe('Go home')
    await home.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
  })
})

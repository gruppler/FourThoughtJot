import { h } from 'vue'
import { RouterView } from 'vue-router'
import { flushPromises, mount } from '@vue/test-utils'
import { rhizome } from '../../msw/handlers.js'
import { selfHealth } from '../../msw/self-health.js'
import { memoryRouter, plugins } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useHealthStore } from 'src/modules/health/stores/health.js'
import AdminModelsPage from 'src/pages/admin/AdminModelsPage.vue'
import health from 'src/modules/health/index.js'

const Stub = { name: 'Stub', render: () => null }

/** Opens a Health page at `path` for alice (or `login`), with a fake Self-Health holding `changes`. */
export async function openHealth (path = '/health', changes = {}, { prepare, login = 'alice' } = {}) {
  rhizome.signIn(login)
  prepare?.()
  await useSessionStore().init()
  const fake = selfHealth({ account: `acct-${login}`, ...changes })
  const router = memoryRouter([
    ...health.routes.map((route) => ({ ...route, path: `/${route.path}` })),
    { path: '/admin/models', component: AdminModelsPage },
    { path: '/', component: Stub },
    { path: '/t/:id', component: Stub }
  ])
  await router.push(path)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  const store = useHealthStore()
  // Your thoughts are Rhizome's: that page reads nothing of Self-Health's.
  if (path.startsWith('/health') && path !== '/health/thoughts') await until(() => store.sections.state && Object.values(store.sections).every((s) => !s.loading))
  await flushPromises()
  const find = (name) => wrapper.find(`[data-test="${name}"]`)
  return { ...fake, router, wrapper, health: store, find, all: (name) => wrapper.findAll(`[data-test="${name}"]`) }
}

/** Waits until `check` is truthy. */
export async function until (check, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`Still not so: ${check}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

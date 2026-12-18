import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { http, HttpResponse } from 'msw'
import { rhizome } from '../../msw/handlers.js'
import { server } from '../../msw/server.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import AdminUsagePage from 'src/pages/admin/AdminUsagePage.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

async function mountAdmin () {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([{ path: '/admin/usage', component: AdminUsagePage }])
  await router.push('/admin/usage')
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const progress = (wrapper) => wrapper.findComponent({ name: 'QLinearProgress' })

describe('AdminUsagePage', () => {
  it('shows today against the budget', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-today').text()).toBe('$2.50 of $10.00')
    expect(progress(wrapper).props('value')).toBeCloseTo(0.25)
    expect(progress(wrapper).props('color')).not.toBe('negative')
  })

  it('keeps the bar full when a day goes over its budget', async () => {
    rhizome.state.cost.today = 14
    const { wrapper } = await mountAdmin()
    expect(progress(wrapper).props('value')).toBe(1)
    expect(progress(wrapper).props('color')).toBe('negative')
  })

  it('marks a day nearly at its budget', async () => {
    rhizome.state.cost.today = 9.5
    const { wrapper } = await mountAdmin()
    expect(progress(wrapper).props('color')).toBe('negative')
  })

  it('says when no budget is set', async () => {
    rhizome.state.cost.budget = 0
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-today').text()).toContain('No daily budget set')
    expect(find(wrapper, 'admin-usage-today').text()).toContain('$2.50')
    expect(progress(wrapper).exists()).toBe(false)
  })

  it('shows the 30-day total and a bar per day, oldest first', async () => {
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-total').text()).toContain('$12.35')
    expect(find(wrapper, 'admin-usage-total').text()).toContain('120 calls')
    const days = wrapper.findAll('[data-test="admin-usage-day"]')
    expect(days.map((d) => d.attributes('data-date'))).toEqual(['2026-12-15', '2026-12-16', '2026-12-17'])
    // The most expensive day fills the chart; the others are in proportion.
    expect(days[0].attributes('style')).toContain('height: 100%')
    expect(days[2].attributes('style')).toContain('height: 42.')
    // The same words the tooltip carries, for a screen reader.
    expect(days[1].attributes('aria-label')).toMatch(/\$4\.00.*50 calls/)
  })

  it('lists modules by cost', async () => {
    rhizome.state.cost.by_module = [
      { module: 'distill', calls: 40, cost: 3.3456 },
      { module: 'chat', calls: 80, cost: 9 },
      { module: 'idle', calls: 2, cost: 0.004 }
    ]
    const { wrapper } = await mountAdmin()
    const rows = wrapper.findAll('[data-test="admin-usage-module"]').map((r) => r.findAll('td').map((c) => c.text()))
    expect(rows).toEqual([
      ['chat', '80', '$9.00'],
      ['distill', '40', '$3.35'],
      ['idle', '2', '< $0.01']
    ])
  })

  it('says the node keeps no usage', async () => {
    rhizome.state.cost = null
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-none').text()).toBe('This node keeps no usage record.')
    expect(find(wrapper, 'admin-error').exists()).toBe(false)
  })

  it('shows an error instead of going blank, and keeps what it had when a refresh fails', async () => {
    const { wrapper } = await mountAdmin()
    server.use(http.get('/api/cost', () => HttpResponse.json({ error: 'database is locked' }, { status: 500 })))
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(find(wrapper, 'admin-error').text()).toContain('database is locked')
    expect(find(wrapper, 'admin-usage-today').text()).toContain('$2.50')
  })

  it('shows the error when the first read fails', async () => {
    server.use(http.get('/api/cost', () => HttpResponse.json({ error: 'database is locked' }, { status: 500 })))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toContain('database is locked')
  })

  it('reads again when the window gains focus, and does not poll', async () => {
    let reads = 0
    server.use(http.get('/api/cost', () => { reads++; return HttpResponse.json(rhizome.state.cost) }))
    const { wrapper } = await mountAdmin()
    expect(reads).toBe(1)
    rhizome.state.cost.today = 5
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(reads).toBe(2)
    expect(find(wrapper, 'admin-usage-today').text()).toContain('$5.00 of $10.00')
  })
})

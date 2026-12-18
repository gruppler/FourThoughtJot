import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { http, HttpResponse } from 'msw'
import { daysAgo, rhizome } from '../../msw/handlers.js'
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
    expect(days.map((d) => d.attributes('data-date'))).toEqual([daysAgo(2), daysAgo(1), daysAgo(0)])
    // The most expensive day fills the chart; the others are in proportion.
    expect(days[0].attributes('style')).toContain('height: 100%')
    expect(days[2].attributes('style')).toContain('height: 42.')
    // The same words the tooltip carries, for a screen reader.
    expect(days[1].attributes('aria-label')).toMatch(/\$4\.00.*50 calls/)
  })

  it('leaves out days older than the 30 the total covers', async () => {
    rhizome.state.cost.daily_totals.push({ date: daysAgo(60), cost: 50, calls: 500 })
    const { wrapper } = await mountAdmin()
    const days = wrapper.findAll('[data-test="admin-usage-day"]').map((d) => d.attributes('data-date'))
    expect(days).toEqual([daysAgo(2), daysAgo(1), daysAgo(0)])
    // The old day does not set the scale either.
    expect(wrapper.findAll('[data-test="admin-usage-day"]')[0].attributes('style')).toContain('height: 100%')
  })

  it('shows zero cost as $0.00', async () => {
    rhizome.state.cost.today = 0
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-today').text()).toBe('$0.00 of $10.00')
  })

  it('says so when the node has made no model calls', async () => {
    Object.assign(rhizome.state.cost, { total: 0, total_calls: 0, today: 0, by_module: [], daily_totals: [] })
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-empty').text()).toBe('No model calls yet')
    expect(wrapper.findAll('[data-test="admin-usage-day"]')).toHaveLength(0)
    expect(wrapper.find('table').exists()).toBe(false)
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

  it('lists models by cost', async () => {
    rhizome.state.cost.by_model = [
      { model: 'qwen3:8b', calls: 70, cost: 0 },
      { model: 'claude-sonnet', calls: 50, cost: 12.3456 }
    ]
    const { wrapper } = await mountAdmin()
    const rows = wrapper.findAll('[data-test="admin-usage-model"]').map((r) => r.findAll('td').map((c) => c.text()))
    expect(rows).toEqual([['claude-sonnet', '50', '$12.35'], ['qwen3:8b', '70', '$0.00']])
  })

  it("lists the node's last calls, newest first as the node sends them, in local time", async () => {
    rhizome.state.cost.recent = [
      { timestamp: '2026-12-17T16:51:29.989611', module: 'cognicist', model: 'qwen3:8b', input_tokens: 5196, output_tokens: 654, cost: 0, model_run_id: null },
      { timestamp: '2026-12-17T09:05:00', module: 'distill', model: 'claude-sonnet', input_tokens: 1200, output_tokens: 80, cost: 0.0123, model_run_id: 'run-1' }
    ]
    const { wrapper } = await mountAdmin()
    expect(wrapper.find('[data-test="admin-usage-calls"]').text()).toContain("The node's last 2 model calls, newest first.")
    const rows = wrapper.findAll('[data-test="admin-usage-call"]').map((r) => r.findAll('td').map((c) => c.text()))
    const when = (iso) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    expect(rows).toEqual([
      [when('2026-12-17T16:51:29.989'), 'cognicist', 'qwen3:8b', '5,196', '654', '$0.00'],
      [when('2026-12-17T09:05:00'), 'distill', 'claude-sonnet', '1,200', '80', '$0.01']
    ])
    expect(rows[0][0]).toMatch(/Dec 17, 2026, 4:51\sPM/)
  })

  it('shows a time it cannot read as the node wrote it', async () => {
    rhizome.state.cost.recent = [{ timestamp: 'yesterday', module: 'chat', model: 'm', input_tokens: 1, output_tokens: 1, cost: 0 }]
    const { wrapper } = await mountAdmin()
    expect(wrapper.find('[data-test="admin-usage-call"] td').text()).toBe('yesterday')
  })

  it('leaves out the calls when the node lists none', async () => {
    const { wrapper } = await mountAdmin()
    expect(wrapper.find('[data-test="admin-usage-calls"]').exists()).toBe(false)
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

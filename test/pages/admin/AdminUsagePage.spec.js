import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { http, HttpResponse } from 'msw'
import { daysAgo, rhizome } from '../../msw/handlers.js'
import { server } from '../../msw/server.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useRhizome } from 'src/services/rhizome/index.js'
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

  describe('recent calls', () => {
    it('says who made each call, where the node knows', async () => {
      const call = (id, name) => ({ timestamp: `2025-01-01T10:0${id}:00`, module: 'chat', model: 'm', input_tokens: 1, output_tokens: 1, cost: 0, speaker_name: name })
      rhizome.state.cost.recent = [call(3, 'Nurse (rhizome:account:0123)'), call(2, 'Alice'), call(1, null)]
      const { wrapper } = await mountAdmin()
      expect(wrapper.findAll('[data-test="admin-usage-who"]').map((el) => el.text())[1]).toBe('Alice')
      expect(wrapper.findAll('[data-test="admin-usage-who"]')[2].text()).toBe('—')
      expect(wrapper.findAll('[data-test="admin-usage-call"]')[1].findAll('.admin-usage__under').map((el) => el.text())).toEqual(['chat', 'Alice'])
    })

    it('has no such column on a node that does not say', async () => {
      rhizome.state.cost.recent = [{ timestamp: '2025-01-01T10:00:00', module: 'chat', model: 'm', input_tokens: 1, output_tokens: 1, cost: 0 }]
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-usage-call').exists()).toBe(true)
      expect(find(wrapper, 'admin-usage-who').exists()).toBe(false)
      expect(find(wrapper, 'admin-usage-calls').text()).not.toContain('Who')
    })

    const NOW = new Date('2026-12-22T14:00:00')
    beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }))
    afterEach(() => vi.useRealTimers())

    const call = (timestamp, extra = {}) => ({ timestamp, module: 'chat', model: 'm', input_tokens: 1, output_tokens: 1, cost: 0, model_run_id: null, ...extra })
    const cells = (wrapper) => wrapper.findAll('[data-test="admin-usage-call"]').map((r) => r.findAll('td').map((c) => c.text().replace(/\s+/g, ' ')))
    const column = (wrapper, i) => cells(wrapper).map((row) => row[i])
    const header = (wrapper, label) => wrapper.findAll('[data-test="admin-usage-calls"] th').find((th) => th.text().includes(label))

    it("lists the node's last calls, newest first", async () => {
      rhizome.state.cost.recent = [
        call('2026-12-22T12:24:29.989611', { module: 'cognicist', model: 'qwen3:8b', input_tokens: 5196, output_tokens: 654 }),
        call('2026-12-17T09:05:00', { module: 'distill', model: 'claude-sonnet', input_tokens: 1200, output_tokens: 80, cost: 0.0123 })
      ]
      const { wrapper } = await mountAdmin()
      expect(find(wrapper, 'admin-usage-calls').text()).toContain("The node's last 2 model calls.")
      // The feature is in its own column and, for a narrow table, under the model.
      expect(cells(wrapper)).toEqual([
        ['12:24 PM', 'cognicist', 'qwen3:8b cognicist', '5,196', '654', '$0.00'],
        ['Dec 17 9:05 AM', 'distill', 'claude-sonnet distill', '1,200', '80', '$0.01']
      ])
      expect(header(wrapper, 'Time').attributes('aria-sort')).toBe('descending')
    })

    it('gives the year only for a call from another one, and the full time in a tooltip', async () => {
      rhizome.state.cost.recent = [call('2025-12-31T23:59:07')]
      const { wrapper } = await mountAdmin()
      expect(column(wrapper, 0)).toEqual(['Dec 31, 2025 11:59 PM'])
      find(wrapper, 'admin-usage-call').findComponent(QTooltip).vm.show()
      await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toMatch(/Wednesday, December 31, 2025.*11:59:07\sPM/))
    })

    it('sorts by a header, largest figures first, and keeps the order through a refresh', async () => {
      rhizome.state.cost.recent = [
        call('2026-12-22T12:00:00', { input_tokens: 900 }),
        call('2026-12-22T11:00:00', { input_tokens: 10084 }),
        call('2026-12-22T10:00:00', { input_tokens: 2059 })
      ]
      const { wrapper } = await mountAdmin()
      await header(wrapper, 'Tokens in').trigger('click')
      expect(column(wrapper, 3)).toEqual(['10,084', '2,059', '900'])
      window.dispatchEvent(new Event('focus'))
      await flushPromises()
      expect(column(wrapper, 3)).toEqual(['10,084', '2,059', '900'])
      await header(wrapper, 'Tokens in').trigger('click')
      expect(column(wrapper, 3)).toEqual(['900', '2,059', '10,084'])
      await header(wrapper, 'Time').trigger('click')
      expect(column(wrapper, 0)).toEqual(['12:00 PM', '11:00 AM', '10:00 AM'])
    })

    it('shows a time it cannot read as the node wrote it', async () => {
      rhizome.state.cost.recent = [call('yesterday')]
      const { wrapper } = await mountAdmin()
      expect(column(wrapper, 0)).toEqual(['yesterday'])
    })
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

  it('names each day in a tooltip', async () => {
    const { wrapper } = await mountAdmin()
    const day = wrapper.findAll('[data-test="admin-usage-day"]')[1]
    day.findComponent(QTooltip).vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe(day.attributes('aria-label')))
    expect(day.attributes('aria-label')).toMatch(/\$4\.00.*50 calls/)
  })

  it('keeps a sliver for each day when no day cost anything', async () => {
    rhizome.state.cost.daily_totals = [{ date: daysAgo(1), cost: 0, calls: 3 }, { date: daysAgo(0), cost: 0, calls: 1 }]
    const { wrapper } = await mountAdmin()
    const days = wrapper.findAll('[data-test="admin-usage-day"]')
    expect(days.map((d) => d.attributes('style'))).toEqual(['height: 2%;', 'height: 2%;'])
    expect(days[0].attributes('aria-label')).toMatch(/\$0\.00.*3 calls/)
  })

  it('reads a node that leaves out its lists and counts as having none', async () => {
    rhizome.state.cost = { today: 1, budget: 10, total: 1 }
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-today').text()).toBe('$1.00 of $10.00')
    expect(find(wrapper, 'admin-usage-empty').text()).toBe('No model calls yet')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('charts the days of a node that lists no modules or calls', async () => {
    rhizome.state.cost = { today: 1, budget: 10, total: 1, total_calls: 2, daily_totals: [{ date: daysAgo(0), cost: 1, calls: 2 }] }
    const { wrapper } = await mountAdmin()
    expect(wrapper.findAll('[data-test="admin-usage-day"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-test="admin-usage-module"]')).toHaveLength(0)
    expect(wrapper.find('[data-test="admin-usage-calls"]').exists()).toBe(false)
  })

  it('counts what a node leaves out as zero or none, and shows a call with no time blank', async () => {
    rhizome.state.cost.recent = [{ module: 'chat', model: 'm', cost: 0 }]
    rhizome.state.cost.by_module = [{ module: 'chat', cost: 1 }]
    delete rhizome.state.cost.by_model
    const { wrapper } = await mountAdmin()
    expect(wrapper.find('[data-test="admin-usage-call"]').findAll('td').map((c) => c.text())).toEqual(['', 'chat', 'm chat', '0', '0', '$0.00'])
    expect(wrapper.find('[data-test="admin-usage-module"]').findAll('td').map((c) => c.text())).toEqual(['chat', '0', '$1.00'])
    expect(find(wrapper, 'admin-usage-total').text()).toContain('120 calls')
    expect(wrapper.find('[data-test="admin-usage-model"]').exists()).toBe(false)
  })

  it('says usage could not be read when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'costs').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe('Usage could not be read.')
  })

  it('does not let an older read put back its figures over a newer one', async () => {
    let finish
    vi.spyOn(useRhizome(), 'costs').mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-usage-today').exists()).toBe(false)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(find(wrapper, 'admin-usage-today').text()).toBe('$2.50 of $10.00')
    finish({ ...rhizome.state.cost, today: 7 })
    await flushPromises()
    expect(find(wrapper, 'admin-usage-today').text()).toBe('$2.50 of $10.00')
  })

  it('does not show the failure of a read a newer one replaced', async () => {
    let fail
    vi.spyOn(useRhizome(), 'costs').mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject }))
    const { wrapper } = await mountAdmin()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    fail(new Error('database is locked'))
    await flushPromises()
    expect(find(wrapper, 'admin-error').exists()).toBe(false)
    expect(find(wrapper, 'admin-usage-today').text()).toBe('$2.50 of $10.00')
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBadge, QTooltip } from 'quasar'
import { h } from 'vue'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import OutboxBadge from 'src/components/OutboxBadge.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const entry = (state) => ({
  clientId: `c-${state}-${Math.random()}`,
  kind: 'vote',
  payload: { id: 1, verity: 1, valence: 0 },
  queuedAt: '2026-12-05T10:00:00.000Z',
  attempts: 0,
  lastError: null,
  state,
  speakerId: 'spk-alice',
  nodeUrl: 'http://node.test'
})

async function mountBadge (options = {}) {
  const router = memoryRouter([
    { path: '/', component: { render: () => h('p') } },
    { path: '/settings', component: { render: () => h('p') } }
  ])
  await router.push('/')
  const wrapper = mount(OutboxBadge, { ...options, global: { plugins: plugins(router) } })
  return { router, wrapper }
}

describe('OutboxBadge', () => {
  it('is hidden with nothing queued or failed', async () => {
    const { wrapper } = await mountBadge()
    expect(wrapper.findComponent(QBadge).exists()).toBe(false)
  })

  it('shows count plus failedCount, coloured by failures', async () => {
    const outbox = useOutboxStore()
    outbox.items = [entry('queued'), entry('queued')]
    const { wrapper } = await mountBadge()
    const badge = wrapper.findComponent(QBadge)
    expect(badge.text()).toBe('2')
    expect(badge.props('color')).toBe('on-primary')
    // Inverted, so it stands out on the primary header.
    expect(badge.classes()).toEqual(expect.arrayContaining(['bg-on-primary', 'text-primary-solid']))
    expect(badge.classes()).not.toContain('outbox-badge--failed')
    expect(badge.attributes('aria-label')).toBe('Outbox: 2')
    outbox.items.push(entry('failed'))
    await flushPromises()
    expect(badge.text()).toBe('3')
    expect(badge.props('color')).toBe('negative')
    expect(badge.classes()).toEqual(expect.arrayContaining(['bg-negative', 'text-white', 'outbox-badge--failed']))
  })

  it('names the outbox in a tooltip', async () => {
    useOutboxStore().items = [entry('queued')]
    const { wrapper } = await mountBadge({ attachTo: document.body })
    wrapper.findComponent(QTooltip).vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Outbox'))
    wrapper.unmount()
  })

  it('routes to settings on click', async () => {
    useOutboxStore().items = [entry('failed')]
    const { router, wrapper } = await mountBadge()
    await wrapper.findComponent(QBadge).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
  })
})

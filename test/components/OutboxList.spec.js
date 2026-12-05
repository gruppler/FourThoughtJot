import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { NODE } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useOutboxStore } from 'src/stores/outbox.js'
import OutboxList from 'src/components/OutboxList.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const base = {
  queuedAt: '2026-12-05T10:00:00.000Z',
  attempts: 0,
  lastError: null,
  state: 'queued',
  speakerId: 'spk-alice',
  nodeUrl: NODE
}
const STAKE = { ...base, clientId: 's1', kind: 'stake', payload: { thought: 'Queued thought.' } }
const FAILED = {
  ...base,
  clientId: 's2',
  kind: 'stake',
  payload: { thought: 'Bad thought.' },
  state: 'failed',
  lastError: { kind: 'validation', message: 'thought required' }
}
const VOTE = { ...base, clientId: 'v1', kind: 'vote', payload: { id: 7, verity: 0.9, valence: -0.25 } }
const OTHER = { ...base, clientId: 's3', kind: 'stake', payload: { thought: 'Theirs.' }, speakerId: 'spk-reader' }
const ELSEWHERE = { ...base, clientId: 's4', kind: 'stake', payload: { thought: 'Away.' }, nodeUrl: 'https://other.test' }

async function mountList (items) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const outbox = useOutboxStore()
  outbox.items = items
  const wrapper = mount(OutboxList, { global: { plugins: plugins() } })
  await flushPromises()
  return { outbox, wrapper }
}

const rows = (wrapper) => wrapper.findAll('[data-test="outbox-item"]')
const within = (row, name) => row.find(`[data-test="${name}"]`)

describe('OutboxList', () => {
  it('says when the outbox is empty', async () => {
    const { wrapper } = await mountList([])
    expect(wrapper.find('[data-test="outbox-empty"]').text()).toBe('Nothing waiting to send')
    expect(rows(wrapper)).toHaveLength(0)
  })

  it('shows one row per item with kind, summary, state and error', async () => {
    const { wrapper } = await mountList([STAKE, FAILED, VOTE])
    const [stake, failed, vote] = rows(wrapper)
    expect(stake.text()).toContain('Stake')
    expect(stake.text()).toContain('Queued thought.')
    expect(within(stake, 'state').text()).toBe('Queued')
    expect(within(stake, 'error').exists()).toBe(false)
    expect(within(stake, 'retry').exists()).toBe(false)
    expect(within(failed, 'state').text()).toBe('Failed')
    expect(within(failed, 'error').text()).toBe('thought required')
    expect(within(failed, 'retry').exists()).toBe(true)
    expect(vote.text()).toContain('Vote')
    expect(within(vote, 'summary').text()).toBe('#7 · Verity 0.9 · Valence -0.25')
    expect(within(vote, 'other-account').exists()).toBe(false)
  })

  it('shows only the kind and date of items of another account or node', async () => {
    const failedOther = { ...OTHER, clientId: 's5', state: 'failed', lastError: { kind: 'validation', message: 'secret error' } }
    const { wrapper } = await mountList([OTHER, ELSEWHERE, failedOther])
    for (const row of rows(wrapper)) {
      expect(within(row, 'other-account').text()).toBe('Another account or node')
      expect(within(row, 'queued-at').text()).toMatch(/^2026-12-05 \d\d:\d\d$/)
      expect(within(row, 'summary').exists()).toBe(false)
      expect(within(row, 'error').exists()).toBe(false)
      expect(within(row, 'discard').exists()).toBe(false)
      expect(within(row, 'retry').exists()).toBe(false)
    }
    expect(wrapper.text()).not.toContain('Theirs.')
    expect(wrapper.text()).not.toContain('Away.')
    expect(wrapper.text()).not.toContain('secret error')
    expect(rows(wrapper)[0].text()).toContain('Stake')
  })

  it('marks every item while logged out', async () => {
    await useSessionStore().init()
    useOutboxStore().items = [STAKE]
    const wrapper = mount(OutboxList, { global: { plugins: plugins() } })
    await flushPromises()
    expect(within(rows(wrapper)[0], 'other-account').exists()).toBe(true)
  })

  it('retries a failed item through the store', async () => {
    const { outbox, wrapper } = await mountList([FAILED])
    const retry = vi.spyOn(outbox, 'retry').mockResolvedValue()
    await within(rows(wrapper)[0], 'retry').trigger('click')
    expect(retry).toHaveBeenCalledWith('s2')
  })

  it('discards after confirmation', async () => {
    const { outbox, wrapper } = await mountList([STAKE, VOTE])
    const discard = vi.spyOn(outbox, 'discard').mockResolvedValue()
    await within(rows(wrapper)[0], 'discard').trigger('click')
    expect(discard).not.toHaveBeenCalled()
    expect(within(rows(wrapper)[0], 'confirm-discard').text()).toContain('Discard this item?')
    expect(within(rows(wrapper)[1], 'confirm-discard').exists()).toBe(false)
    await within(rows(wrapper)[0], 'confirm-discard-yes').trigger('click')
    expect(discard).toHaveBeenCalledWith('s1')
  })

  it('cancels a discard', async () => {
    const { outbox, wrapper } = await mountList([STAKE])
    const discard = vi.spyOn(outbox, 'discard').mockResolvedValue()
    await within(rows(wrapper)[0], 'discard').trigger('click')
    await within(rows(wrapper)[0], 'confirm-discard-no').trigger('click')
    expect(within(rows(wrapper)[0], 'confirm-discard').exists()).toBe(false)
    expect(discard).not.toHaveBeenCalled()
  })
})

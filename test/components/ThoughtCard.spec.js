import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import ICONS from 'src/icons.js'
import ThoughtCard from 'src/components/ThoughtCard.vue'

installQuasarPlugin()

beforeEach(() => {
  atNodeOrigin()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T12:00:00Z') })
})
afterEach(resetApp)

const ENTRY = {
  id: 1,
  thought: 'The river is rising.',
  type: 'statement',
  domain: 'cognicism',
  tier: 'local',
  verity: 0.7,
  valence: 0.25,
  speaker_id: 'spk-alice',
  username: 'Alice',
  timestamp: '2026-12-05T11:55:00Z',
  reply_count: 2
}

const mountCard = (fields = {}, props = {}) =>
  mount(ThoughtCard, { props: { entry: { ...ENTRY, ...fields }, ...props }, global: { plugins: plugins() } })

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)

describe('ThoughtCard', () => {
  it('shows the speaker, time, thought, scores and reply count', () => {
    const wrapper = mountCard()
    expect(find(wrapper, 'speaker').text()).toBe('Alice')
    expect(find(wrapper, 'time').text()).toBe('5 minutes ago')
    expect(find(wrapper, 'time').attributes('title')).toBe(ENTRY.timestamp)
    expect(find(wrapper, 'thought').text()).toBe('The river is rising.')
    expect(find(wrapper, 'verity').text()).toBe('Verity 70%')
    expect(find(wrapper, 'valence').text()).toBe('Valence +0.25')
    expect(find(wrapper, 'replies').text()).toContain('2')
    expect(find(wrapper, 'remote').exists()).toBe(false)
  })

  it('falls back to the local name, then a shortened speaker id', () => {
    expect(find(mountCard({ username: undefined, local_username: 'Far Friend' }), 'speaker').text()).toBe('Far Friend')
    expect(find(mountCard({ username: undefined, speaker_id: 'spk-short' }), 'speaker').text()).toBe('spk-short')
    const long = mountCard({ username: '', speaker_id: 'speaker-0123456789abcdef' })
    expect(find(long, 'speaker').text()).toBe('speaker-01…')
    expect(find(long, 'speaker').attributes('title')).toBe('speaker-0123456789abcdef')
    expect(find(mountCard({ username: undefined, speaker_id: undefined }), 'speaker').text()).toBe('')
  })

  it('shows negative and zero valence, and no reply count as 0', () => {
    expect(find(mountCard({ valence: -0.5 }), 'valence').text()).toBe('Valence -0.50')
    expect(find(mountCard({ valence: 0 }), 'valence').text()).toBe('Valence 0.00')
    expect(find(mountCard({ reply_count: undefined }), 'replies').text()).toContain('0')
  })

  it('shows a dash for missing scores', () => {
    const wrapper = mountCard({ verity: undefined, valence: null })
    expect(find(wrapper, 'verity').text()).toBe('Verity —')
    expect(find(wrapper, 'valence').text()).toBe('Valence —')
  })

  it.each([
    ['statement', 'Statement'],
    ['reflection', 'Reflection'],
    ['prediction', 'Prediction'],
    ['question', 'Question']
  ])('shows the %s type with its icon', (type, label) => {
    const badge = find(mountCard({ type }), 'type')
    expect(badge.text()).toContain(label)
    expect(badge.find(`.${ICONS[type]}`).exists()).toBe(true)
  })

  it('shows no verity for questions', () => {
    expect(find(mountCard({ type: 'question' }), 'verity').text()).toBe('Verity —')
  })

  it.each([
    ['private', 'Private'],
    ['local', 'Local'],
    ['global', 'Global']
  ])('shows the %s tier with its icon', (tier, label) => {
    const badge = find(mountCard({ tier }), 'tier')
    expect(badge.text()).toContain(label)
    expect(badge.find(`.${ICONS[tier]}`).exists()).toBe(true)
  })

  it('shows the domain, or the raw value when unknown', () => {
    expect(find(mountCard({ domain: 'health' }), 'domain').text()).toContain('Health')
    expect(find(mountCard({ domain: 'astrology' }), 'domain').text()).toContain('astrology')
    const missing = mountCard({ domain: undefined, tier: undefined, type: undefined })
    expect(find(missing, 'domain').exists()).toBe(false)
    expect(find(missing, 'tier').exists()).toBe(false)
    expect(find(missing, 'type').exists()).toBe(false)
  })

  it('marks remote entries with the peer name, or its id', () => {
    expect(find(mountCard({ remote: true, peer_id: 'peer-1' }, { peerName: 'Peer One' }), 'remote').text()).toBe('Remote · Peer One')
    expect(find(mountCard({ remote: true, peer_id: 'peer-9' }), 'remote').text()).toBe('Remote · peer-9')
  })

  it('disables Reply on request', () => {
    expect(find(mountCard(), 'reply').attributes('disabled')).toBeUndefined()
    expect(find(mountCard({}, { replyDisabled: true }), 'reply').attributes('disabled')).toBeDefined()
  })

  it('renders text, never markup', () => {
    const wrapper = mountCard({ thought: '<img src=x onerror=alert(1)>', username: '<b>x</b>' })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('b').exists()).toBe(false)
    expect(find(wrapper, 'thought').text()).toBe('<img src=x onerror=alert(1)>')
  })

  describe('events', () => {
    it('opens on a click of the body', async () => {
      const wrapper = mountCard()
      await find(wrapper, 'open').trigger('click')
      expect(wrapper.emitted('open')).toEqual([[{ ...ENTRY }]])
    })

    it.each(['Enter', ' '])('opens on %j', async (key) => {
      const wrapper = mountCard()
      const body = find(wrapper, 'open')
      expect(body.attributes('role')).toBe('link')
      expect(body.attributes('tabindex')).toBe('0')
      await body.trigger('keydown', { key })
      expect(wrapper.emitted('open')).toHaveLength(1)
    })

    it.each(['reply', 'vote'])('emits %s without opening', async (name) => {
      const wrapper = mountCard()
      await find(wrapper, name).trigger('click')
      expect(wrapper.emitted(name)).toEqual([[{ ...ENTRY }]])
      expect(wrapper.emitted('open')).toBeUndefined()
    })
  })
})

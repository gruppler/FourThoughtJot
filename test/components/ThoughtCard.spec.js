import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import ICONS from 'src/icons.js'
import ThoughtCard from 'src/components/ThoughtCard.vue'
import thoughtCardSource from 'src/components/ThoughtCard.vue?raw'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ruleBody } from '../helpers/css-source.js'

installQuasarPlugin()

beforeEach(() => {
  atNodeOrigin()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T12:00:00Z') })
})
enableAutoUnmount(afterEach)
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
const label = (wrapper, name) => find(wrapper, name).attributes('aria-label')
const meter = (wrapper, name) => find(wrapper, name).find('.score-meter__fill').attributes('style') ?? ''

/** The text of the tooltip inside `el`, once shown. */
async function tooltip (el) {
  el.findComponent(QTooltip).vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  return document.body.querySelector('.q-tooltip').textContent
}

describe('ThoughtCard', () => {
  it('shows the speaker, time, thought, scores and reply count', () => {
    const wrapper = mountCard()
    expect(find(wrapper, 'speaker').text()).toBe('Alice')
    expect(find(wrapper, 'time').text()).toBe('· 5 minutes ago')
    expect(find(wrapper, 'thought').text()).toBe('The river is rising.')
    expect(label(wrapper, 'verity')).toBe('Verity 70%')
    expect(meter(wrapper, 'verity')).toContain('width: 70%')
    expect(label(wrapper, 'valence')).toBe('Valence +0.25')
    expect(meter(wrapper, 'valence')).toContain('width: 62.5%')
    expect(find(wrapper, 'replies').text()).toContain('2')
    expect(label(wrapper, 'replies')).toBe('2 replies')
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
    const negative = mountCard({ valence: -0.5 })
    expect(label(negative, 'valence')).toBe('Valence -0.50')
    expect(meter(negative, 'valence')).toContain('width: 25%')
    expect(label(mountCard({ valence: 0 }), 'valence')).toBe('Valence 0.00')
    const none = mountCard({ reply_count: undefined })
    expect(find(none, 'replies').text()).toContain('0')
    expect(label(none, 'replies')).toBe('0 replies')
    expect(label(mountCard({ reply_count: 1 }), 'replies')).toBe('1 reply')
  })

  it('shows a dash for missing scores', () => {
    const wrapper = mountCard({ verity: undefined, valence: null })
    expect(label(wrapper, 'verity')).toBe('Verity —')
    expect(label(wrapper, 'valence')).toBe('Valence —')
    expect(meter(wrapper, 'verity')).toContain('width: 0%')
    expect(meter(wrapper, 'valence')).toContain('width: 0%')
  })

  it.each([
    ['statement', 'Statement'],
    ['reflection', 'Reflection'],
    ['prediction', 'Prediction'],
    ['question', 'Question']
  ])('shows the %s type as a badge in its colour', (type, name) => {
    const wrapper = mountCard({ type })
    const badge = find(wrapper, 'type')
    expect(badge.attributes('aria-label')).toBe(name)
    expect(badge.find(`.${ICONS[type]}`).exists()).toBe(true)
    expect(badge.classes()).toEqual(expect.arrayContaining([`bg-${type}`, `text-on-${type}`]))
    expect(wrapper.find('.thought-card').classes()).toContain(`thought-card--${type}`)
    expect(find(wrapper, 'verity').find('.score-meter__fill').classes()).toContain(`bg-${type}`)
    expect(find(wrapper, 'valence').find('.score-meter__fill').classes()).toContain(`bg-${type}`)
  })

  it('shows the type as a 32px badge with an 18px icon', () => {
    const badge = find(mountCard(), 'type')
    expect(badge.attributes('style')).toContain('font-size: 32px')
    expect(badge.find('.q-avatar__content').attributes('style')).toContain('font-size: 18px')
  })

  it('draws the footer icons at 20px, with Reply and Vote buttons to match', () => {
    const wrapper = mountCard()
    for (const name of ['domain', 'tier']) expect(find(wrapper, name).attributes('style')).toContain('font-size: 20px')
    expect(find(wrapper, 'replies').find('.q-icon').attributes('style')).toContain('font-size: 20px')
    for (const name of ['reply', 'vote']) {
      const button = find(wrapper, name)
      expect(button.attributes('style')).toContain('font-size: 12px')
      expect(button.classes()).toEqual(expect.arrayContaining(['q-btn--round', 'q-btn--dense']))
    }
  })

  it('rings keyboard focus in the card\'s own type ink', () => {
    const rule = ruleBody(thoughtCardSource, /\.thought-card__body:focus-visible/)
    expect(rule).not.toBeNull()
    expect(rule).toMatch(/outline:[^;]*var\(--card-ink\)/)
    const appScss = readFileSync(resolve(process.cwd(), 'src/css/app.scss'), 'utf-8')
    const light = ruleBody(appScss, /^\s*\.thought-card--#\{\$name\}/m)
    expect(light).not.toBeNull()
    expect(light).toMatch(/--card-ink:\s*#\{\$value\}/)
    const dark = ruleBody(appScss, /\.body--dark \.thought-card--#\{\$name\}/)
    expect(dark).not.toBeNull()
    expect(dark).toMatch(/--card-ink:\s*#\{map\.get\(\$type-inks-dark, \$name\)\}/)
  })

  it('shows an unknown type by name in the neutral colour, not the selected type\'s', () => {
    const wrapper = mountCard({ type: 'opinion' })
    const badge = find(wrapper, 'type')
    expect(badge.attributes('aria-label')).toBe('opinion')
    expect(badge.classes()).toEqual(expect.arrayContaining(['bg-secondary', 'text-on-secondary']))
    expect(wrapper.find('.thought-card').classes()).toContain('thought-card--secondary')
    expect(find(wrapper, 'verity').find('.score-meter__fill').classes()).toContain('bg-secondary')
  })

  it('shows no verity for questions', () => {
    const wrapper = mountCard({ type: 'question' })
    expect(label(wrapper, 'verity')).toBe('Verity —')
    expect(meter(wrapper, 'verity')).toContain('width: 0%')
  })

  it.each([
    ['private', 'Private'],
    ['local', 'Local'],
    ['global', 'Global']
  ])('shows the %s tier with its icon', (tier, name) => {
    const icon = find(mountCard({ tier }), 'tier')
    expect(icon.attributes('aria-label')).toBe(`Tier: ${name}`)
    expect(icon.classes()).toContain(ICONS[tier])
  })

  it('shows an unknown tier by its raw value', () => {
    expect(label(mountCard({ tier: 'cosmic' }), 'tier')).toBe('Tier: cosmic')
  })

  it('shows the domain, or the raw value when unknown', () => {
    expect(label(mountCard({ domain: 'health' }), 'domain')).toBe('Domain: Health')
    expect(label(mountCard({ domain: 'cognicism' }), 'domain')).toBe('Domain: General')
    expect(label(mountCard({ domain: 'astrology' }), 'domain')).toBe('Domain: astrology')
    const missing = mountCard({ domain: undefined, tier: undefined, type: undefined })
    expect(find(missing, 'domain').exists()).toBe(false)
    expect(find(missing, 'tier').exists()).toBe(false)
    expect(find(missing, 'type').exists()).toBe(false)
  })

  it('marks remote entries with the peer name, or its id', () => {
    expect(label(mountCard({ remote: true, peer_id: 'peer-1' }, { peerName: 'Peer One' }), 'remote')).toBe('Remote · Peer One')
    expect(label(mountCard({ remote: true, peer_id: 'peer-9' }), 'remote')).toBe('Remote · peer-9')
  })

  it.each([
    ['type', 'Statement'],
    ['time', ENTRY.timestamp],
    ['domain', 'Domain: General'],
    ['tier', 'Tier: Local'],
    ['verity', 'Verity 70%'],
    ['valence', 'Valence +0.25'],
    ['replies', '2 replies'],
    ['reply', 'Reply'],
    ['vote', 'Vote']
  ])('explains the %s in a tooltip', async (name, text) => {
    const wrapper = mount(ThoughtCard, { props: { entry: ENTRY }, attachTo: document.body, global: { plugins: plugins() } })
    expect(await tooltip(find(wrapper, name))).toBe(text)
  })

  it('names the peer of a remote entry in a tooltip', async () => {
    const wrapper = mount(ThoughtCard, {
      props: { entry: { ...ENTRY, remote: true, peer_id: 'peer-1' }, peerName: 'Peer One' },
      attachTo: document.body,
      global: { plugins: plugins() }
    })
    expect(await tooltip(find(wrapper, 'remote'))).toBe('Remote · Peer One')
  })

  it('names the icon-only buttons', () => {
    const wrapper = mountCard()
    expect(find(wrapper, 'reply').attributes('aria-label')).toBe('Reply')
    expect(find(wrapper, 'vote').attributes('aria-label')).toBe('Vote')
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

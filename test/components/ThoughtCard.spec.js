import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { HttpResponse } from 'msw'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { server } from '../msw/server.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'
import { useComposerStore } from 'src/stores/composer.js'
import { forgetManifests } from 'src/utils/node-id.js'
import ICONS from 'src/icons.js'
import ThoughtCard from 'src/components/ThoughtCard.vue'
import thoughtCardSource from 'src/components/ThoughtCard.vue?raw'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ruleBody } from '../helpers/css-source.js'
import { rhizome } from '../msw/handlers.js'
import { useSessionStore } from 'src/stores/session.js'
import { iconPath } from '../helpers/icon.js'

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
    expect(find(wrapper, 'time').text()).toBe('5 minutes ago')
    expect(find(wrapper, 'thought').text()).toBe('The river is rising.')
    expect(label(wrapper, 'verity')).toBe('Verity 70%')
    expect(meter(wrapper, 'verity')).toContain('width: 70%')
    expect(label(wrapper, 'valence')).toBe('Valence +0.25')
    expect(meter(wrapper, 'valence')).toContain('width: 62.5%')
    expect(find(wrapper, 'replies').text()).toBe('2')
    expect(label(wrapper, 'reply')).toBe('Reply · 2 replies')
    expect(find(wrapper, 'remote').exists()).toBe(false)
  })

  it('keeps its time up to date while it is shown, without counting seconds', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-05T12:00:00Z') })
    try {
      const wrapper = mountCard({ timestamp: '2026-12-05T11:59:40Z', last_reply_at: '2026-12-05T11:59:50Z' })
      expect(find(wrapper, 'time').text()).toBe('now')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(find(wrapper, 'time').text()).toBe('1 minute ago')
      expect(find(wrapper, 'last-reply').text()).toContain('1 minute ago')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows an app's author by name, without its account code", () => {
    expect(find(mountCard({ username: 'nurse [9b3b6ee6b545]' }), 'speaker').text()).toBe('nurse')
  })

  it('falls back to the local name, then a shortened speaker id', async () => {
    expect(find(mountCard({ username: undefined, local_username: 'Far Friend' }), 'speaker').text()).toBe('Far Friend')
    expect(find(mountCard({ username: undefined, speaker_id: 'spk-short' }), 'speaker').text()).toBe('spk-short')
    const long = mountCard({ username: '', speaker_id: 'speaker-0123456789abcdef' })
    expect(find(long, 'speaker').text()).toBe('speaker-01…')
    expect(find(long, 'speaker').attributes('title')).toBeUndefined()
    expect(await tooltip(find(long, 'speaker'))).toBe('Show thoughts by speaker-01…')
    expect(find(mountCard({ username: undefined, speaker_id: undefined }), 'speaker').text()).toBe('')
  })

  it('shows negative and zero valence, and no reply count as 0', () => {
    const negative = mountCard({ valence: -0.5 })
    expect(label(negative, 'valence')).toBe('Valence -0.50')
    expect(meter(negative, 'valence')).toContain('width: 25%')
    expect(label(mountCard({ valence: 0 }), 'valence')).toBe('Valence 0.00')
    const none = mountCard({ reply_count: undefined })
    expect(find(none, 'replies').exists()).toBe(false)
    expect(label(none, 'reply')).toBe('Reply · 0 replies')
    expect(label(mountCard({ reply_count: 1 }), 'reply')).toBe('Reply · 1 reply')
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
    expect(iconPath(badge.find('.q-icon'))).toBe(ICONS[type])
    expect(badge.classes()).toEqual(expect.arrayContaining([`bg-${type}`, `text-on-${type}`]))
    expect(wrapper.find('.thought-card').classes()).toContain(`thought-card--${type}`)
    expect(find(wrapper, 'replies').classes()).toEqual(expect.arrayContaining([`bg-${type}`, `text-on-${type}`]))
    expect(find(wrapper, 'verity').find('.score-meter__fill').classes()).toContain(`bg-${type}`)
    expect(find(wrapper, 'valence').find('.score-meter__fill').classes()).toContain(`bg-${type}`)
  })

  it('shows the type as a 32px badge with an 18px icon', () => {
    const badge = find(mountCard(), 'type')
    expect(badge.attributes('style')).toContain('font-size: 32px')
    expect(badge.find('.q-avatar__content').attributes('style')).toContain('font-size: 18px')
  })

  it('draws the tier icon at 18px, with larger Reply and Vote buttons grouped with More', () => {
    const wrapper = mountCard()
    expect(find(wrapper, 'tier').attributes('style')).toContain('font-size: 18px')
    for (const name of ['reply', 'vote']) {
      const button = find(wrapper, name)
      expect(button.attributes('style')).toContain('font-size: 14px')
      expect(button.classes()).toContain('q-btn--dense')
    }
    const group = wrapper.find('.q-btn-group')
    expect(['reply', 'vote', 'more'].map((name) => group.find(`[data-test="${name}"]`).exists())).toEqual([true, true, true])
  })

  it('keeps the footer on one line, each count a badge on its button', async () => {
    const { useVoteSummariesStore } = await import('src/stores/vote-summaries.js')
    useVoteSummariesStore().put(ENTRY, { original: null, aggregate: { verity: 0.4, valence: 0, count: 3 }, iris: null })
    const wrapper = mountCard()
    expect(wrapper.find('.thought-card__footer').classes()).toContain('no-wrap')
    expect(wrapper.find('.thought-card__actions').classes()).toContain('no-wrap')
    for (const [button, badge] of [['reply', 'replies'], ['vote', 'votes']]) {
      const el = find(find(wrapper, button), badge)
      expect(el.classes()).toEqual(expect.arrayContaining(['q-badge', 'q-badge--floating', 'q-badge--rounded']))
    }
  })

  it('gives the meters the space left, at a width every card shares', () => {
    const meters = ruleBody(thoughtCardSource, /\.thought-card__meters/)
    expect(meters).toMatch(/flex: 1 1 0/)
    expect(meters).toMatch(/min-width: 0/)
  })

  it('rings keyboard focus in the card\'s own type ink', () => {
    const rule = ruleBody(thoughtCardSource, /\.thought-card__body:focus-visible/)
    expect(rule).not.toBeNull()
    expect(rule).toMatch(/outline:[^;]*var\(--card-ink\)/)
    const appScss = readFileSync(resolve(process.cwd(), 'src/css/app.scss'), 'utf-8')
    const light = ruleBody(appScss, /^\s*\.thought-card--#\{\$name\},\s*\.vote-breakdown--#\{\$name\}/m)
    expect(light).not.toBeNull()
    expect(light).toMatch(/--card-ink:\s*#\{\$value\}/)
    const dark = ruleBody(appScss, /\.body--dark \.thought-card--#\{\$name\},\s*\.body--dark \.vote-breakdown--#\{\$name\}/)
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

  it('stripes a question\'s verity track, which has no score', () => {
    const wrapper = mountCard({ type: 'question' })
    expect(label(wrapper, 'verity')).toBe('Questions have no verity')
    expect(meter(wrapper, 'verity')).toContain('width: 0%')
    expect(wrapper.find('[data-test="verity"] .score-meter__track').classes()).toContain('score-meter__track--striped')
    expect(wrapper.find('[data-test="valence"] .score-meter__track').classes()).not.toContain('score-meter__track--striped')
  })

  it.each([
    ['private', 'Private'],
    ['local', 'Local'],
    ['global', 'Global']
  ])('shows the %s tier with its icon', (tier, name) => {
    const icon = find(mountCard({ tier }), 'tier')
    expect(icon.attributes('aria-label')).toBe(`Tier: ${name}`)
    expect(iconPath(icon)).toBe(ICONS[tier])
  })

  it('shows an unknown tier by its raw value', () => {
    expect(label(mountCard({ tier: 'cosmic' }), 'tier')).toBe('Tier: cosmic')
  })

  it('names the domain after the speaker and puts the time, then the tier in the corner, at the right, leaving the footer to meters and actions', () => {
    const wrapper = mountCard({ domain: 'health', remote: true, peer_id: 'peer-1' })
    const header = wrapper.find('.thought-card__header')
    const order = header.findAll('[data-test]').map((el) => el.attributes('data-test'))
    expect(order).toEqual(['type', 'speaker', 'domain', 'time', 'tier'])
    // A peer's node has a line of its own, under the header and above the text.
    const html = wrapper.html()
    expect(html.indexOf('data-test="remote"')).toBeGreaterThan(html.indexOf('thought-card__header'))
    expect(html.indexOf('data-test="remote"')).toBeLessThan(html.indexOf('data-test="thought"'))
    expect(find(wrapper, 'remote').text()).toBe('On peer-1')
    expect(find(wrapper, 'domain').text()).toBe('· Health')
    expect(wrapper.find('.thought-card__footer [data-test="domain"]').exists()).toBe(false)
    expect(wrapper.find('.thought-card__footer [data-test="tier"]').exists()).toBe(false)
  })

  it('labels the meters with icons for verity and valence', () => {
    const wrapper = mountCard()
    expect(iconPath(find(wrapper, 'verity').find('.q-icon'))).toBe(ICONS.verity)
    expect(iconPath(find(wrapper, 'valence').find('.q-icon'))).toBe(ICONS.valence)
    expect(wrapper.find('.thought-card__footer').text()).not.toMatch(/\bV\b/)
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
    expect(label(mountCard({ remote: true, peer_id: 'peer-1' }, { peerName: 'Peer One' }), 'remote')).toBe('On Peer One, a connected node')
    expect(label(mountCard({ remote: true, peer_id: 'peer-9' }), 'remote')).toBe('On peer-9, a connected node')
    // The node's name shows in the header; an unnamed node by the start of its id.
    expect(find(mountCard({ remote: true, peer_id: 'peer-1' }, { peerName: 'Peer One' }), 'remote').text()).toContain('Peer One')
    expect(find(mountCard({ remote: true, peer_id: 'rhizome:56d27c1ce3c7d9e1' }), 'remote').text()).toContain('56d27c1c')
  })

  it.each([
    ['type', 'Statement'],
    ['time', new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' }).format(new Date(ENTRY.timestamp))],
    ['domain', 'Domain: General'],
    ['tier', 'Tier: Local'],
    ['verity', 'Verity 70%'],
    ['valence', 'Valence +0.25'],
    ['reply', 'Reply · 2 replies'],
    ['vote', 'Vote · 0 votes']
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
    expect(await tooltip(find(wrapper, 'remote'))).toBe('On Peer One, a connected node')
  })

  it('names the icon-only buttons', () => {
    const wrapper = mountCard()
    expect(find(wrapper, 'reply').attributes('aria-label')).toBe('Reply · 2 replies')
    expect(find(wrapper, 'vote').attributes('aria-label')).toBe('Vote · 0 votes')
  })

  it('lets the thought text be selected for copying', () => {
    expect(find(mountCard(), 'thought').classes()).toContain('jot-selectable')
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

describe('ThoughtCard votes', () => {
  const SUMMARY = { original: { verity: 0.7, valence: 0.25 }, aggregate: { verity: 0.4, valence: -0.5, count: 3 }, iris: null }

  it('shows no badge before the summary or without votes', async () => {
    const { useVoteSummariesStore } = await import('src/stores/vote-summaries.js')
    const wrapper = mountCard()
    expect(find(wrapper, 'votes').exists()).toBe(false)
    expect(label(wrapper, 'vote')).toBe('Vote · 0 votes')
    useVoteSummariesStore().put(ENTRY, { ...SUMMARY, aggregate: null })
    await wrapper.vm.$nextTick()
    expect(find(wrapper, 'votes').exists()).toBe(false)
    expect(find(wrapper, 'verity').find('[data-test="mark"]').exists()).toBe(false)
  })

  async function votesRequests () {
    const { server } = await import('../msw/server.js')
    const seen = []
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      if (url.pathname === '/api/fourthought/votes') seen.push(url.searchParams.get('id'))
    })
    return seen
  }

  it('asks for its summary once it comes into view', async () => {
    let fire
    vi.stubGlobal('IntersectionObserver', class {
      constructor (callback) { fire = (isIntersecting) => callback([{ isIntersecting }]) }
      observe () {}
      disconnect () {}
    })
    const seen = await votesRequests()
    mountCard()
    fire(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toEqual([])
    fire(true)
    await vi.waitFor(() => expect(seen).toEqual(['1']))
    vi.unstubAllGlobals()
  })

  it('asks at once without IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const seen = await votesRequests()
    mountCard()
    await vi.waitFor(() => expect(seen).toEqual(['1']))
    vi.unstubAllGlobals()
  })

  it('shows the count, the average in a tooltip, and ticks the meters at the average', async () => {
    const { useVoteSummariesStore } = await import('src/stores/vote-summaries.js')
    useVoteSummariesStore().put(ENTRY, SUMMARY)
    const wrapper = mountCard()
    expect(find(wrapper, 'votes').text()).toBe('3')
    // Rhizome's average of the three votes; the original's 70% and +0.25 are not in it.
    expect(label(wrapper, 'vote')).toBe('Vote · 3 votes · Average: Verity 40%, Valence -0.50')
    expect(find(wrapper, 'verity').find('[data-test="mark"]').attributes('style')).toContain('left: 40%')
    expect(find(wrapper, 'valence').find('[data-test="mark"]').attributes('style')).toContain('left: 25%')
    expect(label(wrapper, 'verity')).toBe('Verity 70% · Average 40%')
    expect(label(wrapper, 'valence')).toBe('Valence +0.25 · Average -0.50')
  })

  it('leaves verity out of a question\'s votes', async () => {
    const { useVoteSummariesStore } = await import('src/stores/vote-summaries.js')
    const entry = { ...ENTRY, type: 'question' }
    useVoteSummariesStore().put(entry, SUMMARY)
    const wrapper = mountCard({ type: 'question' })
    expect(label(wrapper, 'vote')).toBe('Vote · 3 votes · Average: Valence -0.50')
    expect(find(wrapper, 'verity').find('[data-test="mark"]').exists()).toBe(false)
  })
})

describe('ThoughtCard more actions', () => {
  async function openMore (wrapper) {
    await wrapper.find('[data-test="more"]').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="reference"]')).not.toBeNull())
  }

  it('cites the thought in the compose draft and opens it, keeping the feed\'s filters', async () => {
    const { memoryRouter } = await import('../helpers/app.js')
    const { useComposerStore } = await import('src/stores/composer.js')
    const Stub = { render: () => null }
    const router = memoryRouter([{ path: '/', component: Stub }, { path: '/compose', component: Stub }])
    await router.push('/?type=question')
    const wrapper = mount(ThoughtCard, { props: { entry: ENTRY }, attachTo: document.body, global: { plugins: plugins(router) } })
    await openMore(wrapper)
    document.body.querySelector('[data-test="reference"]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?type=question#compose'))
    expect(useComposerStore().draft.references).toEqual([{ id: 1, preview: 'The river is rising.', type: ENTRY.type }])
    wrapper.unmount()
  })

  it('asks Iris about the thought where the account may use agents', async () => {
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    const { useChatStore } = await import('src/stores/chat.js')
    const { memoryRouter } = await import('../helpers/app.js')
    const Stub = { render: () => null }
    const router = memoryRouter([{ path: '/', component: Stub }, { path: '/chat', component: Stub }])
    rhizome.signIn('alice')
    await useSessionStore().init()
    const wrapper = mount(ThoughtCard, { props: { entry: ENTRY }, attachTo: document.body, global: { plugins: plugins(router) } })
    await openMore(wrapper)
    expect(document.body.querySelector('[data-test="ask-iris"]').textContent).toContain('Ask Iris about this')
    document.body.querySelector('[data-test="ask-iris"]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/chat'))
    expect(useChatStore().attached).toEqual([{ id: '1', peer_id: null, type: ENTRY.type, thought: ENTRY.thought }])
    wrapper.unmount()
  })

  it("acts on the thought a vote is on, not the vote, and has no menu until that thought is read", async () => {
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    const { useChatStore } = await import('src/stores/chat.js')
    const { memoryRouter } = await import('../helpers/app.js')
    const Stub = { render: () => null }
    const router = memoryRouter([{ path: '/', component: Stub }, { path: '/chat', component: Stub }])
    rhizome.signIn('alice')
    await useSessionStore().init()
    const voted = { ...ENTRY, id: 7, thought: 'The levee will hold.' }
    const vote = { ...ENTRY, id: 8, thought: voted.thought, reply_to: 7, assessment_of: 7, verity: 0.9 }
    const wrapper = mount(ThoughtCard, { props: { entry: vote, parent: { id: 7, loading: true } }, attachTo: document.body, global: { plugins: plugins(router) } })
    expect(wrapper.find('[data-test="more"]').exists()).toBe(false)
    await wrapper.setProps({ parent: { id: 7, entry: voted } })
    await openMore(wrapper)
    document.body.querySelector('[data-test="ask-iris"]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/chat'))
    expect(useChatStore().attached).toEqual([{ id: '7', peer_id: null, type: voted.type, thought: voted.thought }])
    wrapper.unmount()
  })

  it('has no Ask Iris for an account without agents', async () => {
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    rhizome.signIn('reader')
    await useSessionStore().init()
    const wrapper = mount(ThoughtCard, { props: { entry: ENTRY }, attachTo: document.body, global: { plugins: plugins() } })
    await openMore(wrapper)
    expect(document.body.querySelector('[data-test="ask-iris"]')).toBeNull()
    wrapper.unmount()
  })

  it('offers Request feedback for a shared thought, not a private one', async () => {
    const { rhizome } = await import('../msw/handlers.js')
    const { useSessionStore } = await import('src/stores/session.js')
    rhizome.signIn('alice')
    await useSessionStore().init()
    const shared = mount(ThoughtCard, { props: { entry: ENTRY }, attachTo: document.body, global: { plugins: plugins() } })
    await openMore(shared)
    expect(document.body.querySelector('[data-test="request-feedback-open"]')).not.toBeNull()
    expect(document.body.querySelector('[data-test="share-open"]')).not.toBeNull()
    document.body.querySelector('[data-test="request-feedback-open"]').click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="request-feedback"]')).not.toBeNull())
    shared.unmount()
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="reference"]')).toBeNull())
    const secret = mount(ThoughtCard, { props: { entry: { ...ENTRY, tier: 'private' } }, attachTo: document.body, global: { plugins: plugins() } })
    await openMore(secret)
    expect(document.body.querySelector('[data-test="request-feedback-open"]')).toBeNull()
    expect(document.body.querySelector('[data-test="share-open"]')).toBeNull()
    secret.unmount()
  })
})

describe('ThoughtCard references', () => {
  it('lists the cited thoughts below its text, in their type colours, each opening its own', async () => {
    const wrapper = mountCard({}, { references: [{ id: 7, entry: { id: 7, type: 'question', thought: 'Why?', username: 'Ada' } }, { id: 8, unavailable: true }] })
    const html = wrapper.html()
    expect(html.indexOf('data-test="references"')).toBeGreaterThan(html.indexOf('data-test="thought"'))
    const strip = wrapper.find('[data-test="reference"]')
    expect(strip.text()).toBe('Why?')
    expect(strip.attributes('style')).toContain('border-left-color')
    expect(wrapper.find('[data-test="reference-unavailable"]').text()).toBe('Reference unavailable')
    await strip.find('[data-test="reference-open"]').trigger('click')
    expect(wrapper.emitted('open-reference')).toEqual([[7]])
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('unfolds a cited thought in place, whole, and folds it again', async () => {
    const thought = 'A long cited thought that would not fit on one line.\nWith a second line.'
    const wrapper = mountCard({}, { references: [{ id: 7, entry: { id: 7, type: 'question', thought, username: 'Ada', verity: 0.5, valence: 0.2, timestamp: '2026-12-01T10:00:00Z' } }] })
    const strip = () => wrapper.find('[data-test="reference"]')
    expect(strip().attributes('aria-expanded')).toBe('false')
    expect(strip().find('.thought-strip__text--one').exists()).toBe(true)
    await strip().trigger('click')
    expect(strip().attributes('aria-expanded')).toBe('true')
    expect(strip().find('.thought-strip__text--full').exists()).toBe(true)
    expect(strip().text()).toContain('Ada · Question')
    expect(strip().find('[data-test="reference-verity"]').classes()).toContain('score-meter')
    expect(strip().find('[data-test="reference-verity"] .score-meter__track--striped').exists()).toBe(true)
    expect(strip().find('[data-test="reference-valence"]').exists()).toBe(true)
    expect(strip().find('[data-test="reference-time"]').text()).not.toBe('')
    expect(wrapper.emitted('open-reference')).toBeUndefined()
    expect(wrapper.emitted('open')).toBeUndefined()
    await strip().trigger('keydown', { key: 'Enter' })
    expect(strip().attributes('aria-expanded')).toBe('false')
  })
})

describe('ThoughtCard mentions', () => {
  it('shows a Discord mention by the name its author staked under, or as an unknown user', async () => {
    const { useFeedStore } = await import('src/stores/feed.js')
    useFeedStore().byId = { 9: { id: 9, user_id: '951209158441570317', username: 'Ada', thought: 'x' } }
    const wrapper = mountCard({ thought: 'Goals with <@951209158441570317> and <@317834161497047040>.' })
    expect(find(wrapper, 'thought').text()).toBe('Goals with @Ada and @user.')
    const mentions = wrapper.findAll('[data-test="mention"]')
    expect(mentions.map((m) => m.classes().includes('thought-card__mention--unknown'))).toEqual([false, true])
  })
})

describe('ThoughtCard unavailable references', () => {
  it('unfolds to say why, below it, and folds again', async () => {
    const wrapper = mountCard({}, { references: [{ id: 12, unavailable: true }] })
    const strip = wrapper.find('[data-test="reference-unavailable"]')
    expect(strip.attributes('role')).toBe('button')
    expect(strip.attributes('aria-expanded')).toBe('false')
    expect(strip.find('[data-test="reference-why"]').exists()).toBe(false)
    await strip.trigger('click')
    expect(strip.attributes('aria-expanded')).toBe('true')
    expect(strip.find('[data-test="reference-why"]').text()).toBe('Thought #12 is on this node but cannot be shown: it may be private or removed.')
    expect(strip.find('[data-test="reference-meta"]').exists()).toBe(false)
    expect(wrapper.emitted('open')).toBeUndefined()
    await strip.trigger('keydown', { key: 'Enter' })
    expect(strip.find('[data-test="reference-why"]').exists()).toBe(false)
  })

  const why = async (reference) => {
    const wrapper = mountCard({}, { references: [{ ...reference, unavailable: true }] })
    const strip = wrapper.find('[data-test="reference-unavailable"]')
    await strip.trigger('click')
    return strip.find('[data-test="reference-why"]').text()
  }

  it('explains a thought from another node that no peer could supply, with the node\'s answer', async () => {
    const text = await why({ id: 'fourthought:stake:e72ee56d-bc77-5b1d:53044', reason: 'referenced thought unavailable' })
    expect(text).toContain('#53044')
    expect(text).toContain('another node (ledger e72ee56d…)')
    expect(text).toContain('“referenced thought unavailable”')
  })

  it('explains a thought on this node it may not show', async () => {
    expect(await why({ id: 12 })).toBe('Thought #12 is on this node but cannot be shown: it may be private or removed.')
  })

  it('marks the strip with the unavailable icon', () => {
    const wrapper = mountCard({}, { references: [{ id: 12, unavailable: true }] })
    expect(wrapper.findComponent({ name: 'ThoughtStrip' }).props('icon')).toBe(ICONS.unavailable)
  })
})

describe('ThoughtCard speaker mentions', () => {
  const mentions = [
    { node_id: 'rhizome:home', speaker_id: 'spk-bob', name: 'Bob' },
    { node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }
  ]

  it("links each speaker to their thoughts, on their own node", async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const { memoryRouter } = await import('../helpers/app.js')
    const router = memoryRouter([{ path: '/', component: { render: () => null } }])
    await router.push('/')
    const wrapper = mount(ThoughtCard, {
      props: { entry: { ...ENTRY, thought: 'Ask @Bob and @Carol, not @Dan.', mentions } },
      attachTo: document.body,
      global: { plugins: plugins(router) }
    })
    await vi.waitFor(() => expect(wrapper.find('a[data-test="mention"]').exists()).toBe(true))
    const found = wrapper.findAll('[data-test="mention"]')
    expect(found.map((m) => m.text())).toEqual(['@Bob', '@Carol'])
    expect(found[0].attributes('href')).toContain('speaker=spk-bob')
    expect(found[0].attributes('href')).toContain('name=Bob')
    expect(found[1].element.tagName).toBe('A')
    expect(found[1].attributes('href')).toContain('peer=peer-1')
    expect(found[1].attributes('href')).toContain('speaker=src-carol')
    expect(found[0].attributes('title')).toBeUndefined()
    expect(await tooltip(found[1])).toBe('Show thoughts by Carol')
    expect(find(wrapper, 'thought').text()).toBe('Ask @Bob and @Carol, not @Dan.')
  })
})

describe('ThoughtCard latest reply', () => {
  it('shows when the thread was last answered, highlighted while it is new to the reader', async () => {
    const reply = new Date(Date.now() - 5 * 60000).toISOString()
    const wrapper = mountCard({ last_reply_at: reply, type: 'prediction' })
    const line = find(wrapper, 'last-reply')
    expect(line.text()).toContain('Latest reply 5 minutes ago')
    expect(line.classes()).not.toContain('text-prediction-ink')
    await wrapper.setProps({ newReplies: true })
    expect(find(wrapper, 'last-reply').text()).toContain('New replies · 5 minutes ago')
    expect(find(wrapper, 'last-reply').classes()).toContain('text-prediction-ink')
    await find(wrapper, 'last-reply').trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('shows nothing for a thought without a reply time', () => {
    expect(mountCard().find('[data-test="last-reply"]').exists()).toBe(false)
  })
})

describe('ThoughtCard open forms', () => {
  it("shows Reply or Vote in the thought's type colour while its form is open", async () => {
    const wrapper = mountCard({ type: 'prediction' }, { active: 'reply' })
    expect(find(wrapper, 'reply').classes()).toContain('text-prediction-ink')
    expect(find(wrapper, 'reply').attributes('aria-expanded')).toBe('true')
    expect(find(wrapper, 'vote').classes()).not.toContain('text-prediction-ink')
    await wrapper.setProps({ active: 'vote' })
    expect(find(wrapper, 'vote').classes()).toContain('text-prediction-ink')
    expect(find(wrapper, 'reply').classes()).not.toContain('text-prediction-ink')
    await wrapper.setProps({ active: null })
    expect(find(wrapper, 'vote').attributes('aria-expanded')).toBe('false')
    expect(find(wrapper, 'vote').classes()).not.toContain('text-prediction-ink')
  })
})

describe('ThoughtCard tooltips and keys', () => {
  const Stub = { render: () => null }

  async function routed (props, path = '/') {
    const router = memoryRouter([{ path: '/', component: Stub }, { path: '/t/:id', component: Stub }])
    await router.push(path)
    const wrapper = mount(ThoughtCard, { props, attachTo: document.body, global: { plugins: plugins(router) } })
    return { router, wrapper }
  }

  it('tells the latest reply\'s exact time in a tooltip, and its keys do not open the thread twice', async () => {
    const reply = new Date(Date.now() - 5 * 60000).toISOString()
    const wrapper = mountCard({ last_reply_at: reply })
    const line = find(wrapper, 'last-reply')
    await line.trigger('keydown', { key: 'Enter' })
    await line.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('open')).toBeUndefined()
    expect(await tooltip(line)).toMatch(/2026/)
  })

  it('names the menu in a tooltip', async () => {
    const wrapper = mountCard()
    expect(await tooltip(find(wrapper, 'more'))).toBe('More actions')
    await find(wrapper, 'more').trigger('click')
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('follows the speaker\'s link without opening the thread', async () => {
    const { router, wrapper } = await routed({ entry: ENTRY })
    const link = find(wrapper, 'speaker')
    expect(link.element.tagName).toBe('A')
    await link.trigger('keydown', { key: 'Enter' })
    await link.trigger('keydown', { key: ' ' })
    await link.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.query.speaker).toBe('spk-alice'))
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it.each([
    ['channel', '<#123456>', 'Discord channel 123456'],
    ['role', '<@&234567>', 'Discord role 234567'],
    ['user it does not know', '<@345678>', 'Discord user 345678, not known here']
  ])('explains a Discord %s mention in a tooltip', async (_, markup, text) => {
    const wrapper = mountCard({ thought: `Ask ${markup}.` })
    expect(await tooltip(find(wrapper, 'mention'))).toBe(text)
  })

  it('names a speaker it cannot link as one on another node', async () => {
    forgetManifests()
    server.use(...rhizome({ 'GET /.well-known/rhizome': () => HttpResponse.json({ error: 'down' }, { status: 503 }) }))
    const mentions = [{ node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }]
    const { wrapper } = await routed({ entry: { ...ENTRY, thought: 'Ask @Carol.', mentions } })
    await flushPromises()
    const mention = find(wrapper, 'mention')
    expect(mention.element.tagName).toBe('SPAN')
    expect(await tooltip(mention)).toBe('Carol, a speaker on another node')
    forgetManifests()
  })

  it('follows a speaker mention\'s link without opening the thread', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const mentions = [{ node_id: 'rhizome:home', speaker_id: 'spk-bob', name: 'Bob' }]
    const { router, wrapper } = await routed({ entry: { ...ENTRY, thought: 'Ask @Bob.', mentions } })
    await vi.waitFor(() => expect(wrapper.find('a[data-test="mention"]').exists()).toBe(true))
    const link = wrapper.find('a[data-test="mention"]')
    await link.trigger('keydown', { key: 'Enter' })
    await link.trigger('keydown', { key: ' ' })
    await link.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.query.speaker).toBe('spk-bob'))
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('leaves verity out of the average where no vote has one', () => {
    useVoteSummariesStore().put(ENTRY, { original: null, aggregate: { verity: 0.4, valence: null, count: 2 }, iris: null })
    const wrapper = mountCard()
    expect(label(wrapper, 'vote')).toBe('Vote · 2 votes · Average: Verity 40%')
    expect(label(wrapper, 'valence')).toBe('Valence +0.25')
  })

  it('labels a peer\'s thought by a short id until its node is known', () => {
    const wrapper = mountCard({ remote: true, peer_id: undefined })
    expect(find(wrapper, 'remote').text()).toBe('On')
  })

  it.each([
    ['its stake address', { stake_id: 'fourthought:stake:p:9' }, 'fourthought:stake:p:9'],
    ['its id, without one', { id: 9 }, 9]
  ])('cites a peer\'s thought in the draft by %s, through its peer, from any page', async (_, fields, id) => {
    const entry = { ...ENTRY, id: 'p9', remote: true, peer_id: 'peer-1', ...fields }
    const { router, wrapper } = await routed({ entry }, '/t/7?view=tree')
    await find(wrapper, 'more').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="reference"]')).not.toBeNull())
    document.body.querySelector('[data-test="reference"]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
    expect(useComposerStore().draft.references).toEqual([{ id, peer_id: 'peer-1', preview: ENTRY.thought, type: ENTRY.type }])
  })

  it('opens Share for a peer\'s thought as a dialog of its own, kept open as the card changes', async () => {
    const entry = { ...ENTRY, id: 'p9', remote: true, peer_id: 'peer-1', stake_id: 'fourthought:stake:p:9' }
    const { router, wrapper } = await routed({ entry })
    await find(wrapper, 'more').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="share-open"]')).not.toBeNull())
    document.body.querySelector('[data-test="share-open"]').click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="share"]')).not.toBeNull())
    expect(decodeURIComponent(router.currentRoute.value.hash)).toBe('#share-peer-1-fourthought:stake:p:9')
    await wrapper.setProps({ newReplies: true })
    document.body.querySelector('[data-test="share"]').click()
    expect(document.body.querySelector('[data-test="share"]')).not.toBeNull()
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('keeps its Request feedback dialog open as the card changes, without opening the thread', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const { wrapper } = await routed({ entry: { ...ENTRY, stake_id: 'fourthought:stake:abc:1' } })
    await find(wrapper, 'more').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="request-feedback-open"]')).not.toBeNull())
    document.body.querySelector('[data-test="request-feedback-open"]').click()
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="request-feedback"]')).not.toBeNull())
    await wrapper.setProps({ newReplies: true })
    document.body.querySelector('[data-test="request-feedback"]').click()
    expect(document.body.querySelector('[data-test="request-feedback"]')).not.toBeNull()
    expect(wrapper.emitted('open')).toBeUndefined()
  })
})

describe('ThoughtCard parents', () => {
  const PARENT = { ...ENTRY, id: 7, thought: 'The levee will hold.', verity: 0.6, valence: 0.1 }

  it('shows the thought it replies to above it, opening that thought by click, Enter or Space', async () => {
    const wrapper = mountCard({ id: 8, reply_to: 7 }, { parent: { id: 7, entry: PARENT } })
    const above = find(wrapper, 'replying-to')
    expect(above.find('.text-caption').text()).toBe('Replying to')
    const open = find(wrapper, 'parent-open')
    expect(open.attributes('aria-label')).toBe('Open the thought replied to')
    expect(open.text()).toContain('The levee will hold.')
    await open.trigger('click')
    await open.trigger('keydown', { key: 'Enter' })
    await open.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('open-reference')).toEqual([[7], [7], [7]])
    expect(wrapper.emitted('open')).toBeUndefined()
    // The meters open nothing on a thought that is not a vote.
    await wrapper.find('.thought-card__meters').trigger('click')
    expect(find(wrapper, 'vote-comparison').exists()).toBe(false)
  })

  it('says the thought it replies to is unavailable, with the reason', async () => {
    const wrapper = mountCard({ id: 8, reply_to: 7 }, { parent: { id: 7, reason: 'gone' } })
    const strip = find(wrapper, 'reference-unavailable')
    expect(strip.text()).toContain('Reference unavailable')
    expect(find(wrapper, 'reference-why').text()).toBe('Thought #7 is on this node but cannot be shown: it may be private or removed. The node said: “gone”.')
  })

  it('draws a cited thought still being read as a skeleton', () => {
    const wrapper = mountCard({}, { references: [{ id: 7, loading: true }] })
    expect(find(wrapper, 'reference-pending').exists()).toBe(true)
  })

  it('compares a vote with the thought it votes on, unfolding by its body or meters', async () => {
    useVoteSummariesStore().put(PARENT, { original: { verity: 0.6, valence: 0.1 }, aggregate: { verity: 0.4, valence: -0.5, count: 3 }, iris: { verity: 0.8, valence: 0 } })
    const vote = { ...ENTRY, id: 8, thought: PARENT.thought, reply_to: 7, assessment_of: 7, verity: 0.9, valence: 0.5 }
    const wrapper = mountCard(vote, { parent: { id: 7, entry: PARENT } })
    expect(find(wrapper, 'voted-on').find('.text-caption').text()).toBe('Voted on')
    expect(find(wrapper, 'parent-open').attributes('aria-label')).toBe('Open the thought voted on')
    expect(find(wrapper, 'thought').exists()).toBe(false)
    expect(label(wrapper, 'verity')).toBe('Verity 90% · Original 60% · Average 40%')
    const body = find(wrapper, 'open')
    expect(body.attributes('role')).toBe('button')
    expect(body.attributes('aria-expanded')).toBe('false')
    await body.trigger('click')
    expect(body.attributes('aria-expanded')).toBe('true')
    expect(wrapper.emitted('open')).toBeUndefined()
    const breakdown = wrapper.findComponent({ name: 'VoteBreakdown' })
    expect(breakdown.props()).toMatchObject({
      entry: PARENT,
      summary: { original: { verity: 0.6, valence: 0.1 }, aggregate: { verity: 0.4, valence: -0.5, count: 3 }, iris: { verity: 0.8, valence: 0 } },
      values: { verity: 0.9, valence: 0.5 },
      valuesLabel: expect.stringContaining('Alice')
    })
    await find(wrapper, 'vote-comparison').trigger('click')
    expect(body.attributes('aria-expanded')).toBe('false')
    await wrapper.find('.thought-card__meters').trigger('click')
    expect(body.attributes('aria-expanded')).toBe('true')
    await wrapper.find('.thought-card__meters').trigger('click')
    expect(body.attributes('aria-expanded')).toBe('false')
  })
})

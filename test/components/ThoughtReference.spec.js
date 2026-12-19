import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { QTooltip } from 'quasar'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import ThoughtReference from 'src/components/ThoughtReference.vue'

installQuasarPlugin()

beforeEach(() => {
  atNodeOrigin()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T12:00:00Z') })
})
enableAutoUnmount(afterEach)
afterEach(resetApp)

const ENTRY = {
  id: 7,
  thought: 'The river is rising.',
  type: 'statement',
  verity: 0.7,
  valence: 0.25,
  speaker_id: 'spk-alice',
  username: 'Alice',
  timestamp: '2026-12-05T11:55:00Z'
}

const mountReference = (props = {}, slots = {}) =>
  mount(ThoughtReference, { props: { id: 7, ...props }, slots, attachTo: document.body, global: { plugins: plugins() } })

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const strip = (wrapper) => wrapper.find('.thought-reference')
const caption = (wrapper) => strip(wrapper).find('.text-caption.ellipsis')

/** The reference requests the fake node is sent, as their query strings. */
function referenceReads () {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === '/api/fourthought/reference') seen.push(Object.fromEntries(url.searchParams))
  })
  return seen
}

/** The text of the tooltip inside `el`, once shown. */
async function tooltip (el) {
  el.findComponent(QTooltip).vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  return document.body.querySelector('.q-tooltip').textContent.trim()
}

describe('ThoughtReference', () => {
  it('shows one line of the thought, folded, as a button', () => {
    const wrapper = mountReference({ entry: ENTRY })
    expect(strip(wrapper).attributes('data-test')).toBe('reference')
    expect(strip(wrapper).attributes('role')).toBe('button')
    expect(strip(wrapper).attributes('tabindex')).toBe('0')
    expect(strip(wrapper).attributes('aria-expanded')).toBe('false')
    expect(strip(wrapper).find('.thought-strip__text').text()).toBe('The river is rising.')
    expect(caption(wrapper).exists()).toBe(false)
    expect(find(wrapper, 'reference-meta').exists()).toBe(false)
  })

  it('unfolds on a click to who staked it, its scores and when, and folds again', async () => {
    const wrapper = mountReference({ entry: ENTRY })
    await strip(wrapper).trigger('click')
    expect(strip(wrapper).attributes('aria-expanded')).toBe('true')
    expect(caption(wrapper).text()).toBe('Alice · Statement')
    expect(find(wrapper, 'reference-verity').exists()).toBe(true)
    expect(find(wrapper, 'reference-valence').exists()).toBe(true)
    expect(find(wrapper, 'reference-time').text()).toBe('5 minutes ago')
    await strip(wrapper).trigger('click')
    expect(strip(wrapper).attributes('aria-expanded')).toBe('false')
    expect(find(wrapper, 'reference-meta').exists()).toBe(false)
  })

  it('unfolds with Enter or Space too, without scrolling the page', async () => {
    const wrapper = mountReference({ entry: ENTRY })
    await strip(wrapper).trigger('keydown', { key: 'Enter' })
    expect(strip(wrapper).attributes('aria-expanded')).toBe('true')
    const space = new KeyboardEvent('keydown', { key: ' ', cancelable: true, bubbles: true })
    strip(wrapper).element.dispatchEvent(space)
    await flushPromises()
    expect(space.defaultPrevented).toBe(true)
    expect(strip(wrapper).attributes('aria-expanded')).toBe('false')
  })

  it('keeps its clicks and keys from reaching what holds it', async () => {
    const outer = vi.fn()
    const wrapper = mountReference({ entry: ENTRY })
    wrapper.element.parentElement.addEventListener('click', outer)
    wrapper.element.parentElement.addEventListener('keydown', outer)
    await strip(wrapper).trigger('click')
    await strip(wrapper).trigger('keydown', { key: 'Enter' })
    await strip(wrapper).trigger('keydown', { key: ' ' })
    expect(outer).not.toHaveBeenCalled()
  })

  it('tells the exact time in a tooltip', async () => {
    const wrapper = mountReference({ entry: ENTRY, unfolded: true })
    expect(await tooltip(find(wrapper, 'reference-time'))).toMatch(/2026/)
  })

  it('explains its scores, and marks a question as having no verity', async () => {
    const statement = mountReference({ entry: ENTRY, unfolded: true })
    const fill = (name) => find(statement, name).find('.score-meter__fill').attributes('style')
    expect(fill('reference-verity')).toContain('width: 70%')
    expect(fill('reference-valence')).toContain('width: 62.5%')
    expect(find(statement, 'reference-verity').attributes('aria-label')).toBe('Verity 70%')
    expect(find(statement, 'reference-valence').attributes('aria-label')).toBe('Valence +0.25')
    const question = mountReference({ entry: { ...ENTRY, type: 'question', valence: -0.5 }, unfolded: true })
    expect(find(question, 'reference-verity').attributes('aria-label')).toBe('Questions have no verity')
    expect(find(question, 'reference-verity').find('.score-meter__track--striped').exists()).toBe(true)
    expect(find(question, 'reference-valence').attributes('aria-label')).toBe('Valence -0.50')
  })

  it('shows empty meters for scores the thought does not have', () => {
    const wrapper = mountReference({ entry: { ...ENTRY, verity: null, valence: undefined }, unfolded: true })
    expect(find(wrapper, 'reference-verity').attributes('aria-label')).toBe('Verity —')
    expect(find(wrapper, 'reference-valence').attributes('aria-label')).toBe('Valence —')
    expect(find(wrapper, 'reference-verity').find('.score-meter__fill').attributes('style')).toContain('width: 0%')
    expect(find(wrapper, 'reference-valence').find('.score-meter__fill').attributes('style')).toContain('width: 0%')
  })

  it.each([
    ['a local name', { local_username: 'Ali' }, 'Ali · Statement'],
    ['no name but an id', { username: '' }, 'spk-alice · Statement'],
    ['a type it does not know', { type: 'koan' }, 'Alice · koan'],
    ['no type', { type: '' }, 'Alice']
  ])('names who staked it and as what, given %s', (_, fields, text) => {
    const wrapper = mountReference({ entry: { ...ENTRY, ...fields }, unfolded: true })
    expect(caption(wrapper).text()).toBe(text)
  })

  it('in brief, puts its time after who staked it, with no scores', async () => {
    const wrapper = mountReference({ entry: ENTRY, unfolded: true, brief: true })
    expect(caption(wrapper).text()).toMatch(/^Alice · Statement ·\s+5 minutes ago/)
    expect(find(wrapper, 'reference-meta').exists()).toBe(false)
    expect(await tooltip(find(wrapper, 'reference-time'))).toMatch(/2026/)
  })

  it('emits open from its Open button without unfolding, and explains the button', async () => {
    const wrapper = mountReference({ entry: ENTRY })
    const open = find(wrapper, 'reference-open')
    await open.trigger('click')
    await open.trigger('keydown', { key: 'Enter' })
    await open.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('open')).toEqual([[]])
    expect(strip(wrapper).attributes('aria-expanded')).toBe('false')
    expect(await tooltip(open)).toBe('Open thought')
  })

  it('takes more buttons in its actions slot', () => {
    const wrapper = mountReference({ entry: ENTRY }, { actions: '<button data-test="extra">Drop</button>' })
    expect(find(wrapper, 'extra').text()).toBe('Drop')
  })

  it('shows its preview, then reads the thought the first time it unfolds', async () => {
    const reads = referenceReads()
    rhizome.state.entries.push({ ...ENTRY, thought: 'The river is rising fast.' })
    const wrapper = mountReference({ preview: { type: 'question', thought: 'The river…' } })
    expect(strip(wrapper).find('.thought-strip__text').text()).toBe('The river…')
    expect(reads).toEqual([])
    await strip(wrapper).trigger('click')
    expect(find(wrapper, 'reference-loading').exists()).toBe(true)
    expect(strip(wrapper).find('.thought-reference__caption-skeleton').exists()).toBe(true)
    await vi.waitFor(() => expect(strip(wrapper).find('.thought-strip__text').text()).toBe('The river is rising fast.'))
    expect(caption(wrapper).text()).toBe('Alice · Statement')
    await strip(wrapper).trigger('click')
    await strip(wrapper).trigger('click')
    await flushPromises()
    expect(reads).toEqual([{ id: '7' }])
  })

  it('reads a peer\'s thought through its peer', async () => {
    const reads = referenceReads()
    rhizome.state.entries.push(ENTRY)
    mountReference({ peerId: 'peer-1', unfolded: true })
    await vi.waitFor(() => expect(reads).toEqual([{ id: '7', peer_id: 'peer-1' }]))
  })

  it('shows its number while there is nothing yet to show', () => {
    const wrapper = mountReference({ id: 42 })
    expect(strip(wrapper).find('.thought-strip__text').text()).toBe('#42')
  })

  it('does not unfold while the page is still reading it', async () => {
    const reads = referenceReads()
    const wrapper = mountReference({ loading: true })
    expect(find(wrapper, 'reference-pending').exists()).toBe(true)
    await strip(wrapper).trigger('click')
    await flushPromises()
    expect(strip(wrapper).attributes('aria-expanded')).toBe('false')
    expect(reads).toEqual([])
  })

  it('as a link\'s preview, shows itself unfolded with nothing to press', async () => {
    rhizome.state.entries.push(ENTRY)
    const wrapper = mountReference({ passive: true })
    expect(strip(wrapper).attributes('role')).toBeUndefined()
    expect(strip(wrapper).attributes('tabindex')).toBeUndefined()
    expect(strip(wrapper).attributes('aria-expanded')).toBeUndefined()
    expect(find(wrapper, 'reference-open').exists()).toBe(false)
    await vi.waitFor(() => expect(find(wrapper, 'reference-meta').exists()).toBe(true))
    const space = new KeyboardEvent('keydown', { key: ' ', cancelable: true, bubbles: true })
    strip(wrapper).element.dispatchEvent(space)
    await strip(wrapper).trigger('click')
    await strip(wrapper).trigger('keydown', { key: 'Enter' })
    expect(space.defaultPrevented).toBe(false)
    expect(find(wrapper, 'reference-meta').exists()).toBe(true)
  })

  it('says a thought on this node could not be read, with the node\'s reason, once unfolded', async () => {
    const wrapper = mountReference({ id: 12, unfolded: true })
    await vi.waitFor(() => expect(strip(wrapper).attributes('data-test')).toBe('reference-unavailable'))
    expect(strip(wrapper).find('.thought-strip__text').text()).toBe('Reference unavailable')
    expect(strip(wrapper).classes()).toContain('text-grey')
    expect(find(wrapper, 'reference-open').exists()).toBe(false)
    expect(find(wrapper, 'reference-why').text()).toBe('Thought #12 is on this node but cannot be shown: it may be private or removed. The node said: “referenced thought unavailable”.')
    await strip(wrapper).trigger('click')
    expect(find(wrapper, 'reference-why').exists()).toBe(false)
  })

  it('says which ledger holds a stake it could not read, in the reason the page gives', async () => {
    const wrapper = mountReference({ id: 'fourthought:stake:e72ee56d-bc77:53044', entry: null, reason: 'peer offline' })
    expect(strip(wrapper).attributes('data-test')).toBe('reference-unavailable')
    await strip(wrapper).trigger('click')
    const why = find(wrapper, 'reference-why').text()
    expect(why).toMatch(/^This thought \(#53044\) was staked on another node \(ledger e72ee56d…\)\./)
    expect(why).toMatch(/The node said: “peer offline”\.$/)
  })

  it('gives no reason when the node gave none', async () => {
    server.use(...rhizome({ 'GET /api/fourthought/reference': () => HttpResponse.json({}) }))
    const wrapper = mountReference({ id: 12, unfolded: true })
    await vi.waitFor(() => expect(find(wrapper, 'reference-why').exists()).toBe(true))
    expect(find(wrapper, 'reference-why').text()).toBe('Thought #12 is on this node but cannot be shown: it may be private or removed.')
  })

  it('gives no reason when the read failed without one', async () => {
    vi.spyOn(useRhizome(), 'reference').mockRejectedValue(undefined)
    const wrapper = mountReference({ id: 12, unfolded: true })
    await vi.waitFor(() => expect(find(wrapper, 'reference-why').exists()).toBe(true))
    expect(find(wrapper, 'reference-why').text()).toBe('Thought #12 is on this node but cannot be shown: it may be private or removed.')
  })
})

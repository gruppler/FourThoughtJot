import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useComposerStore } from 'src/stores/composer.js'
import VotePanel from 'src/components/VotePanel.vue'
import ThoughtSliders from 'src/components/ThoughtSliders.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const SUMMARY = { original: { verity: 0.4, valence: -0.2 }, aggregate: { verity: 0.75, valence: 0.5, count: 3 }, iris: null }

async function mountPanel (id = '1', { login = 'alice', open = '1', votes } = {}) {
  rhizome.signIn(login)
  await useSessionStore().init()
  const thread = useThreadStore()
  if (open) await thread.open(open)
  if (votes !== undefined) thread.votes[String(id)] = votes
  const wrapper = mount(VotePanel, { props: { entryId: id }, global: { plugins: plugins() } })
  await flushPromises()
  return { wrapper, thread }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const sliders = (wrapper) => wrapper.findComponent(ThoughtSliders)
const values = (wrapper) => ({ verity: sliders(wrapper).props('verity'), valence: sliders(wrapper).props('valence') })
const disabled = (el) => el.attributes('disabled') !== undefined

describe('VotePanel', () => {
  it('starts from my vote over the aggregate over the original', async () => {
    const mine = await mountPanel('1', { votes: { ...SUMMARY, mine: { verity: 0.9, valence: 0.1 } } })
    expect(values(mine.wrapper)).toEqual({ verity: 0.9, valence: 0.1 })
    mine.wrapper.unmount()
    const aggregate = await mountPanel('1', { votes: SUMMARY })
    expect(values(aggregate.wrapper)).toEqual({ verity: 0.75, valence: 0.5 })
    aggregate.wrapper.unmount()
    const original = await mountPanel('1', { votes: { ...SUMMARY, aggregate: null } })
    expect(values(original.wrapper)).toEqual({ verity: 0.4, valence: -0.2 })
  })

  it('starts from the defaults without a summary, and loads it', async () => {
    let release
    server.use(...rhizome({
      'GET /api/fourthought/votes': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json(SUMMARY))
      })
    }))
    rhizome.signIn('alice')
    await useSessionStore().init()
    const wrapper = mount(VotePanel, { props: { entryId: 2 }, global: { plugins: plugins() } })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(values(wrapper)).toEqual({ verity: 0.5, valence: 0 })
    expect(find(wrapper, 'aggregate').exists()).toBe(false)
    expect(find(wrapper, 'original').exists()).toBe(false)
    release()
    await flushPromises()
    expect(values(wrapper)).toEqual({ verity: 0.75, valence: 0.5 })
  })

  it('keeps what the user set when the summary arrives', async () => {
    const { wrapper, thread } = await mountPanel('1', { votes: { ...SUMMARY, aggregate: null } })
    sliders(wrapper).vm.$emit('update:verity', 0.1)
    sliders(wrapper).vm.$emit('update:valence', -1)
    thread.votes['1'] = SUMMARY
    await flushPromises()
    expect(values(wrapper)).toEqual({ verity: 0.1, valence: -1 })
  })

  it('shows the aggregate with its count, and the original', async () => {
    const { wrapper } = await mountPanel('1', { votes: SUMMARY })
    expect(find(wrapper, 'aggregate').text()).toBe('Average: Verity 75% · Valence +0.50 · 3 votes')
    expect(find(wrapper, 'original').text()).toBe('Original: Verity 40% · Valence -0.20')
  })

  it('counts a single vote', async () => {
    const { wrapper } = await mountPanel('1', { votes: { ...SUMMARY, aggregate: { verity: 1, valence: 0, count: 1 } } })
    expect(find(wrapper, 'aggregate').text()).toContain('1 vote')
    expect(find(wrapper, 'aggregate').text()).not.toContain('1 votes')
  })

  it('disables verity for a question and shows it as a dash', async () => {
    const { wrapper } = await mountPanel('3', { open: '3', votes: SUMMARY })
    expect(sliders(wrapper).props('disableVerity')).toBe(true)
    expect(find(wrapper, 'aggregate').text()).toBe('Average: Verity — · Valence +0.50 · 3 votes')
  })

  it('colours the sliders with the thought\'s type, not the composer\'s', async () => {
    useComposerStore().update({ type: 'statement' })
    const { wrapper } = await mountPanel('3', { open: '3', votes: SUMMARY })
    expect(sliders(wrapper).props('type')).toBe('question')
    for (const name of ['verity', 'valence']) {
      expect(find(wrapper, `${name}-value`).classes()).toEqual(expect.arrayContaining(['bg-question', 'text-on-question']))
    }
  })

  it('colours Vote with the thought\'s type, not the composer\'s', async () => {
    useComposerStore().update({ type: 'statement' })
    const { wrapper } = await mountPanel('3', { open: '3', votes: SUMMARY })
    const classes = find(wrapper, 'cast').classes()
    expect(classes).toEqual(expect.arrayContaining(['bg-question', 'text-on-question']))
    expect(classes).not.toContain('bg-primary')
  })

  it('colours Vote neutrally while the thought is unknown', async () => {
    useComposerStore().update({ type: 'statement' })
    const { wrapper } = await mountPanel('99', { open: null, votes: SUMMARY })
    expect(find(wrapper, 'cast').classes()).toEqual(expect.arrayContaining(['bg-secondary', 'text-on-secondary']))
  })

  it('votes with the slider values', async () => {
    const { wrapper, thread } = await mountPanel('1')
    const cast = vi.spyOn(thread, 'castVote')
    sliders(wrapper).vm.$emit('update:verity', 0.8)
    sliders(wrapper).vm.$emit('update:valence', 0.3)
    await find(wrapper, 'cast').trigger('click')
    expect(cast).toHaveBeenCalledWith('1', 0.8, 0.3)
    await vi.waitFor(() => expect(find(wrapper, 'aggregate').exists()).toBe(true))
    expect(find(wrapper, 'aggregate').text()).toContain('1 vote')
  })

  it('fills in scores the summary leaves out', async () => {
    const { wrapper } = await mountPanel('1', { votes: { original: { verity: null, valence: null }, aggregate: null } })
    expect(values(wrapper)).toEqual({ verity: 0.5, valence: 0 })
    expect(find(wrapper, 'original').text()).toBe('Original: Verity — · Valence —')
  })

  it('starts over for another thought', async () => {
    const { wrapper, thread } = await mountPanel('1', { votes: SUMMARY })
    thread.votes['2'] = { ...SUMMARY, aggregate: null }
    sliders(wrapper).vm.$emit('update:verity', 0.1)
    await wrapper.setProps({ entryId: '2' })
    expect(values(wrapper)).toEqual({ verity: 0.4, valence: -0.2 })
  })

  it('disables Vote while a vote is pending', async () => {
    const { wrapper } = await mountPanel('1', { votes: { ...SUMMARY, mine: { verity: 1, valence: 0 }, pending: true } })
    expect(disabled(find(wrapper, 'cast'))).toBe(true)
  })

  it('says a queued vote is in the outbox', async () => {
    const { wrapper } = await mountPanel('1', { votes: { ...SUMMARY, mine: { verity: 1, valence: 0 }, queued: true } })
    expect(find(wrapper, 'queued').text()).toBe('Vote saved to the outbox')
  })

  it('explains why an account that cannot stake cannot vote', async () => {
    const { wrapper } = await mountPanel('1', { login: 'reader', votes: SUMMARY })
    expect(find(wrapper, 'cannot-stake').text()).toBe('Staking is not enabled for this account')
    expect(disabled(find(wrapper, 'cast'))).toBe(true)
    expect(find(wrapper, 'queued').exists()).toBe(false)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useComposerStore } from 'src/stores/composer.js'
import VotePanel from 'src/components/VotePanel.vue'
import ThoughtSliders from 'src/components/ThoughtSliders.vue'
import { useSettingsStore } from 'src/stores/settings.js'
import { isBusy } from 'src/services/app-update.js'

installQuasarPlugin()

// Most tests here stake or vote directly; the confirmation has its own tests.
beforeEach(() => { useSettingsStore().confirmStakes = false })

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const SUMMARY = { original: { verity: 0.4, valence: -0.2 }, aggregate: { verity: 0.75, valence: 0.5, count: 3 }, iris: null }

async function mountPanel (id = '1', { login = 'alice', open = '1', votes, router } = {}) {
  rhizome.signIn(login)
  await useSessionStore().init()
  const thread = useThreadStore()
  if (open) await thread.open(open)
  if (votes !== undefined) thread.votes[String(id)] = votes
  const wrapper = mount(VotePanel, { props: { entryId: id }, global: { plugins: router ? plugins(router) : plugins() } })
  await flushPromises()
  return { wrapper, thread }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const sliders = (wrapper) => wrapper.findComponent(ThoughtSliders)
const values = (wrapper) => ({ verity: sliders(wrapper).props('verity'), valence: sliders(wrapper).props('valence') })
const cells = (wrapper, name) => find(wrapper, name).findAll('th, td').map((c) => c.text().replace(/\s+/g, ' ').trim())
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
    expect(find(wrapper, 'row-average').exists()).toBe(false)
    expect(cells(wrapper, 'row-original')).toEqual(['Original', '—', '—'])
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

  it('averages the votes, showing their change from the original', async () => {
    const { wrapper } = await mountPanel('1', { votes: SUMMARY })
    expect(cells(wrapper, 'row-original')).toEqual(['Original · Alice', '40%', '-0.20'])
    // Rhizome's average of three votes, 75% and +0.50; the original is not in it.
    expect(cells(wrapper, 'row-average')).toEqual(['Average · 3 votes', '75% +35', '+0.50 +0.70'])
  })

  it('counts a single vote', async () => {
    const { wrapper } = await mountPanel('1', { votes: { ...SUMMARY, aggregate: { verity: 1, valence: 0, count: 1 } } })
    expect(cells(wrapper, 'row-average')[0]).toBe('Average · 1 vote')
  })

  it('disables verity for a question and leaves it out of the breakdown', async () => {
    const { wrapper } = await mountPanel('3', { open: '3', votes: SUMMARY })
    expect(sliders(wrapper).props('disableVerity')).toBe(true)
    expect(cells(wrapper, 'row-average')).toEqual(['Average · 3 votes', '+0.50 +0.70'])
    expect(find(wrapper, 'strip-verity').exists()).toBe(false)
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
    await vi.waitFor(() => expect(find(wrapper, 'row-average').exists()).toBe(true))
    expect(cells(wrapper, 'row-average')[0]).toBe('Average · 1 vote')
    await vi.waitFor(() => expect(cells(wrapper, 'row-mine')).toEqual([expect.stringMatching(/^You · /), '80% +30', '+0.30 +0.30']))
  })

  it('asks before voting, showing the vote', async () => {
    useSettingsStore().confirmStakes = true
    const { wrapper, thread } = await mountPanel('1')
    const cast = vi.spyOn(thread, 'castVote')
    sliders(wrapper).vm.$emit('update:verity', 0.8)
    sliders(wrapper).vm.$emit('update:valence', -0.25)
    await find(wrapper, 'cast').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="confirm-stake"]')).not.toBeNull())
    expect(document.body.querySelector('[data-test="confirm-vote-values"]').textContent.replace(/\s+/g, ' ').trim()).toBe('Verity 80% · Valence -0.25')
    expect(cast).not.toHaveBeenCalled()
    document.body.querySelector('[data-test="confirm-stake-ok"]').click()
    await vi.waitFor(() => expect(cast).toHaveBeenCalledWith('1', 0.8, -0.25))
    wrapper.unmount()
  })

  it('signs a positive valence in the confirmation', async () => {
    useSettingsStore().confirmStakes = true
    const { wrapper } = await mountPanel('1')
    sliders(wrapper).vm.$emit('update:verity', 0.6)
    sliders(wrapper).vm.$emit('update:valence', 0.4)
    await find(wrapper, 'cast').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="confirm-vote-values"]')).not.toBeNull())
    expect(document.body.querySelector('[data-test="confirm-vote-values"]').textContent.replace(/\s+/g, ' ').trim()).toBe('Verity 60% · Valence +0.40')
    wrapper.unmount()
  })

  it('opens the confirmation in the page\'s address, one per thought', async () => {
    useSettingsStore().confirmStakes = true
    const router = memoryRouter([{ path: '/t/:id', component: { render: () => null } }])
    await router.push('/t/1')
    const { wrapper } = await mountPanel('1', { router })
    await find(wrapper, 'cast').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.hash).toBe('#confirm-vote-1'))
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="confirm-stake"]')).not.toBeNull())
    document.body.querySelector('[data-test="confirm-stake-cancel"]').click()
    await vi.waitFor(() => expect(router.currentRoute.value.hash).toBe(''))
    wrapper.unmount()
  })

  it('fills in scores the summary leaves out', async () => {
    const { wrapper } = await mountPanel('1', { votes: { original: { verity: null, valence: null }, aggregate: null } })
    expect(values(wrapper)).toEqual({ verity: 0.5, valence: 0 })
    expect(cells(wrapper, 'row-original')).toEqual(['Original · Alice', '—', '—'])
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

  it('holds a new version while scores are set but not cast', async () => {
    const { wrapper } = await mountPanel()
    expect(isBusy()).toBe(false)
    wrapper.vm.set({ verity: 0.123 })
    await flushPromises()
    expect(isBusy()).toBe(true)
    await wrapper.vm.cast()
    await flushPromises()
    expect(isBusy()).toBe(false)
    wrapper.vm.set({ verity: 0.9 })
    await flushPromises()
    wrapper.unmount()
    expect(isBusy()).toBe(false)
  })
})

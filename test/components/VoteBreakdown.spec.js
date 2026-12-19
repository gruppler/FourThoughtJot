import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import VoteBreakdown from 'src/components/VoteBreakdown.vue'
import voteBreakdownSource from 'src/components/VoteBreakdown.vue?raw'
import { ruleBody } from '../helpers/css-source.js'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const ENTRY = { id: 1, type: 'statement', username: 'Alice', speaker_id: 'spk-alice', verity: 0.4, valence: -0.2 }
const SUMMARY = { original: { verity: 0.4, valence: -0.2 }, aggregate: { verity: 0.7, valence: 0.3, count: 2 }, iris: null }
const VOTERS = [
  { speakerId: 'spk-bob', name: 'Bob', verity: 0.9, valence: 0.6, timestamp: null, iris: false },
  { speakerId: 'spk-alice', name: 'Alice', verity: 0.5, valence: 0, timestamp: null, iris: false },
  { speakerId: 'spk-iris', name: 'Iris', verity: 0.3, valence: -0.5, timestamp: null, iris: true }
]

async function mountBreakdown (props = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const wrapper = mount(VoteBreakdown, {
    props: { entry: ENTRY, summary: SUMMARY, voters: VOTERS, values: { verity: 0.6, valence: 0.1 }, ...props },
    global: { plugins: plugins() }
  })
  await flushPromises()
  return wrapper
}

const rows = (wrapper) => wrapper.findAll('tbody tr').map((tr) => [tr.attributes('data-test'), ...tr.findAll('th, td').map((c) => c.text().replace(/\s+/g, ' ').trim())])

describe('VoteBreakdown', () => {
  it('lists the original, the average, me, then each voter with their change from the original', async () => {
    const wrapper = await mountBreakdown()
    expect(rows(wrapper)).toEqual([
      ['row-original', 'Original · Alice', '40%', '-0.20'],
      ['row-average', 'Average · 2 votes', '70% +30', '+0.30 +0.50'],
      ['row-mine', 'You', '50% +10', '0.00 +0.20'],
      ['row-voter', 'Bob', '90% +50', '+0.60 +0.80'],
      ['row-iris', 'Iris · Iris', '30% −10', '-0.50 −0.30']
    ])
  })

  it("averages the votes alone, as Rhizome does, leaving the original out", async () => {
    const summary = { ...SUMMARY, aggregate: { verity: 0.9, valence: 0.6, count: 1 } }
    const wrapper = await mountBreakdown({ summary, voters: VOTERS.filter((v) => v.speakerId !== 'spk-alice') })
    // Bob's vote alone; Alice's original (40%, -0.20) is not counted.
    expect(rows(wrapper)[1]).toEqual(['row-average', 'Average · 1 vote', '90% +50', '+0.60 +0.80'])
    expect(wrapper.find('[data-test="strip-valence"] [data-test="mark-average"]').attributes('style')).toContain('left: 80%')
  })

  it('shows my vote from this session before the listing has it, with its status', async () => {
    const wrapper = await mountBreakdown({ voters: [], summary: { ...SUMMARY, mine: { verity: 0.4, valence: -0.2 }, queued: true } })
    expect(rows(wrapper)).toContainEqual(['row-mine', 'You · In the outbox', '40% ±0', '-0.20 ±0.00'])
  })

  it('marks every vote and the slider position on both strips', async () => {
    const wrapper = await mountBreakdown()
    const strip = wrapper.find('[data-test="strip-valence"]')
    expect(strip.findAll('[data-test="mark-voter"]')).toHaveLength(2)
    const at = (kind) => strip.find(`[data-test="mark-${kind}"]`).attributes('style')
    expect(at('original')).toContain('left: 40%')
    expect(at('average')).toContain('left: 65%')
    expect(at('yours')).toContain('left: 55%')
    expect(wrapper.find('[data-test="strip-verity"] [data-test="mark-yours"]').attributes('style')).toContain('left: 60%')
  })

  it('leaves verity out for a question', async () => {
    const wrapper = await mountBreakdown({ entry: { ...ENTRY, type: 'question' } })
    expect(wrapper.find('[data-test="strip-verity"]').exists()).toBe(false)
    expect(rows(wrapper)[0]).toEqual(['row-original', 'Original · Alice', '-0.20'])
  })

  it("compares someone's vote with the original and the average, named, with its change from the original", async () => {
    const wrapper = await mountBreakdown({ voters: null, summary: { ...SUMMARY, mine: { verity: 0.2, valence: 0 } }, values: { verity: 0.9, valence: -0.5 }, valuesLabel: "Bob's vote" })
    expect(rows(wrapper)).toEqual([
      ['row-original', 'Original · Alice', '40%', '-0.20'],
      ['row-average', 'Average · 2 votes', '70% +30', '+0.30 +0.50'],
      ['row-vote', "Bob's vote", '90% +50', '-0.50 −0.30']
    ])
    expect(wrapper.text()).toContain("Bob's vote")
    expect(wrapper.text()).not.toContain('Your vote')
    expect(wrapper.find('[data-test="no-votes"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="no-voters"]').exists()).toBe(false)
  })

  it('says when nobody has voted', async () => {
    const wrapper = await mountBreakdown({ voters: [], summary: { ...SUMMARY, aggregate: null } })
    expect(wrapper.find('[data-test="no-votes"]').text()).toBe('No votes yet')
  })

  it("explains that a peer's thought has no voter list, and shows Iris from the summary", async () => {
    const wrapper = await mountBreakdown({ entry: { ...ENTRY, remote: true }, voters: null, summary: { ...SUMMARY, iris: { verity: 0.2, valence: 0 } } })
    expect(wrapper.find('[data-test="no-voters"]').exists()).toBe(true)
    expect(rows(wrapper).map((row) => row[0])).toEqual(['row-original', 'row-average', 'row-iris'])
  })

  it('shows Iris once when both the listing and the summary have her vote', async () => {
    const wrapper = await mountBreakdown({ summary: { ...SUMMARY, iris: { verity: 0.2, valence: 0 } } })
    const iris = rows(wrapper).filter((row) => row[0] === 'row-iris')
    expect(iris).toEqual([['row-iris', 'Iris · Iris', '30% −10', '-0.50 −0.30']])
  })

  it('shows Iris from the summary when the listing has only people', async () => {
    const wrapper = await mountBreakdown({ voters: VOTERS.filter((v) => !v.iris), summary: { ...SUMMARY, iris: { verity: 0.2, valence: 0 } } })
    expect(rows(wrapper).map((row) => row[0])).toEqual(['row-original', 'row-average', 'row-iris', 'row-mine', 'row-voter'])
  })

  it('takes the original from the thought without a summary, unnamed when it has no speaker name', async () => {
    const wrapper = await mountBreakdown({ entry: { ...ENTRY, username: '' }, summary: null, voters: [] })
    expect(rows(wrapper)).toEqual([['row-original', 'Original', '40%', '-0.20']])
  })

  it('says my vote is being sent', async () => {
    const wrapper = await mountBreakdown({ voters: [], summary: { ...SUMMARY, mine: { verity: 0.5, valence: 0 }, pending: true } })
    expect(rows(wrapper)).toContainEqual(['row-mine', 'You · Sending', '50% +10', '0.00 +0.20'])
  })

  it('gives no change from an original without scores, nor for a vote without them', async () => {
    const voters = [{ speakerId: 'spk-bob', name: 'Bob', verity: null, valence: null, timestamp: null, iris: false }]
    const wrapper = await mountBreakdown({ voters, summary: { ...SUMMARY, original: { verity: null, valence: null } } })
    expect(rows(wrapper)).toEqual([
      ['row-original', 'Original · Alice', '—', '—'],
      ['row-average', 'Average · 2 votes', '70%', '+0.30'],
      ['row-voter', 'Bob', '—', '—']
    ])
  })
})

describe('VoteBreakdown your vote colour', () => {
  it("draws the your-vote circles in the thought's type ink, neutral for an unknown type", async () => {
    const wrapper = await mountBreakdown({ entry: { ...ENTRY, type: 'prediction' } })
    expect(wrapper.classes()).toContain('vote-breakdown--prediction')
    const unknown = await mountBreakdown({ entry: { ...ENTRY, type: 'riddle' } })
    expect(unknown.classes()).toContain('vote-breakdown--secondary')
    expect(ruleBody(voteBreakdownSource, /\.vote-breakdown__mark--yours/)).toMatch(/border:\s*2px solid var\(--card-ink, var\(--q-secondary\)\)/)
  })
})

describe('VoteBreakdown stacking', () => {
  it("keeps its marks' stacking, legend included, below the page's sticky bars", () => {
    expect(ruleBody(voteBreakdownSource, /\n\.vote-breakdown/)).toMatch(/isolation:\s*isolate/)
  })
})


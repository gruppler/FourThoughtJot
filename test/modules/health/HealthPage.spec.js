import { afterEach, describe, expect, it, vi } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { proposed, reading, stamp } from '../../msw/self-health.js'
import { fakeSpeech } from '../../fakes/speech.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'
import { useNurseStore } from 'src/modules/health/stores/nurse.js'
import { useSessionStore } from 'src/stores/session.js'

installQuasarPlugin()
setupPage()
afterEach(() => vi.restoreAllMocks())

const thought = () => { rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 90, thought: 'Slept seven hours.', domain: 'health', tier: 'private' }) }
const honest = ({ prompt }) => {
  const [, tag, value] = /^My (\w+) is ([\d.]+)/.exec(prompt) ?? []
  return tag ? [proposed(tag, value)] : []
}
const field = (wrapper, tag) => wrapper.find(`[data-test="reading"][data-tag="${tag}"]`)
async function type (wrapper, tag, value) {
  await field(wrapper, tag).find('input').setValue(value)
  await field(wrapper, tag).trigger('submit')
}
const BANNED = /trackable|stake|verity|protocol/i

describe('a first visit', () => {
  it('is the field, three suggestions, four things to track, and nothing else', async () => {
    const { wrapper, find, all, calls } = await openHealth('/health')
    expect(find('tell-input').exists()).toBe(true)
    expect(all('suggestion').map((b) => b.text())).toEqual(['Slept well', 'Headache', 'Took a reading'])
    expect(find('intro').text()).toBe('Tell the Nurse in your own words. It turns what you say into private records you approve.')
    expect(all('reading').map((f) => f.attributes('data-tag'))).toEqual(['mood', 'stress', 'weight', 'heartRate'])
    expect(wrapper.findAll('section').map((s) => s.attributes('data-test'))).toEqual(['starting'])
    expect(wrapper.text()).not.toMatch(BANNED)
    expect(calls).toEqual([])
  })

  it('fills the field from a suggestion, without sending', async () => {
    const { all, health, calls } = await openHealth('/health')
    await all('suggestion')[1].trigger('click')
    expect(health.draft).toBe('I have a headache.')
    expect(calls).toEqual([])
  })

  it('keeps the other fields, and what is typed in them, when one is saved', async () => {
    const { wrapper, health } = await openHealth('/health', { nurse: honest })
    await field(wrapper, 'weight').find('input').setValue('175')
    await type(wrapper, 'heartRate', '62')
    await until(() => health.tracked.length === 1 && field(wrapper, 'heartRate').find('[data-test="reading-saved"]').exists())
    expect(field(wrapper, 'heartRate').find('[data-test="reading-saved"]').text()).toBe('Saved 62 bpm')
    expect(field(wrapper, 'heartRate').find('input').element.value).toBe('')
    expect(field(wrapper, 'weight').find('input').element.value).toBe('175')
  })
})

describe('a reading', () => {
  it('says it is saving, and stays with Retry when that fails', async () => {
    let fail
    const { wrapper } = await openHealth('/health', { nurse: () => new Promise((_resolve, reject) => { fail = reject }) })
    await type(wrapper, 'heartRate', '62')
    expect(field(wrapper, 'heartRate').find('[data-test="reading-saving"]').text()).toContain('Saving…')
    await until(() => fail)
    fail(new Error('No model'))
    await until(() => field(wrapper, 'heartRate').find('[data-test="reading-error"]').exists())
    expect(field(wrapper, 'heartRate').text()).toContain('It wasn\'t saved: No model')
    expect(field(wrapper, 'heartRate').find('[data-test="reading-save"]').text()).toBe('Retry')
    expect(field(wrapper, 'heartRate').find('input').element.value).toBe('62')
  })

  it('shows what the Nurse proposed when it is not what was typed', async () => {
    const { wrapper, find } = await openHealth('/health', { nurse: () => [proposed('heartRate', 26)] })
    await type(wrapper, 'heartRate', '62')
    await until(() => find('reading-proposal').exists())
    expect(find('reading-proposal-value').text()).toBe('26')
    expect(field(wrapper, 'heartRate').find('[data-test="reading-error"]').text()).toContain('understood something else')
  })
})

describe('what waits', () => {
  const waiting = () => ({ proposals: [{ id: 'p-1', status: 'pending', created_at: stamp(2), ...proposed('heartRate', 62), definition: { tag: 'heartRate', unit: 'bpm' } }] })

  it('says a reading from an earlier day is recorded as today, and records it', async () => {
    const { wrapper, find, health } = await openHealth('/health', waiting())
    expect(find('reading-proposal').text()).toContain('Heart rate')
    expect(find('reading-proposal-value').text()).toBe('62 bpm')
    expect(find('reading-proposal-late').text()).toBe('Will be recorded as today')
    await find('proposal-stake').trigger('click')
    await until(() => !find('reading-proposal').exists() && health.tracked.length === 1)
    await until(() => wrapper.find('[data-test="trend"]').exists())
  })

  it('puts it away with Not now, and brings it back with Undo', async () => {
    const { find, calls } = await openHealth('/health', waiting())
    await find('proposal-discard').trigger('click')
    await until(() => find('toast-undo').exists() && !find('reading-proposal').exists())
    await find('toast-undo').trigger('click')
    await until(() => find('reading-proposal').exists())
    expect(calls).toEqual([])
  })

  it('has it dismissed once the offer to undo ends, or the page is left', async () => {
    const { find, state } = await openHealth('/health', waiting())
    const [proposal] = state.proposals
    await find('proposal-discard').trigger('click')
    await until(() => find('toast-undo').exists())
    expect(proposal.status).toBe('pending')
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await until(() => proposal.status === 'dismissed' && !find('toast-undo').exists())
  })

  it('drops one put away on another device when the page is looked at again', async () => {
    const { find, state } = await openHealth('/health', waiting())
    await until(() => find('reading-proposal').exists())
    state.proposals[0].status = 'dismissed'
    document.dispatchEvent(new Event('visibilitychange'))
    await until(() => !find('reading-proposal').exists())
  })
})

describe('a thought the Nurse proposes', () => {
  const payload = { thought: 'I sleep worse after coffee.', type: 'reflection', domain: 'health', tier: 'private', verity: 0.8, valence: -0.2, author: 'agent', reply_to: null, references: [1, 2] }
  const edits = (calls) => calls.filter((c) => c.path.endsWith('/text')).map((c) => c.body)

  it('loses the references removed from it before it is staked', async () => {
    const { wrapper, find, calls } = await openHealth('/health', { proposals: [{ id: 'p-1', kind: 'thought', status: 'pending', created_at: stamp(0), payload }] })
    await find('proposal-edit').trigger('click')
    await wrapper.findAll('[data-test="proposal-reference-remove"]')[0].trigger('click')
    await find('proposal-stake').trigger('click')
    await until(() => !find('proposal').exists())
    expect(edits(calls)).toMatchObject([{ thought: payload.thought, references: [2] }])
  })

  it('says nothing of its references when only its words change', async () => {
    const { find, calls } = await openHealth('/health', { proposals: [{ id: 'p-1', kind: 'thought', status: 'pending', created_at: stamp(0), payload }] })
    await find('proposal-edit').trigger('click')
    await find('proposal-input').setValue('I sleep badly after coffee.')
    await find('proposal-stake').trigger('click')
    await until(() => !find('proposal').exists())
    expect(edits(calls)).toMatchObject([{ thought: 'I sleep badly after coffee.' }])
    expect(edits(calls)[0]).not.toHaveProperty('references')
  })
})

describe('telling the Nurse', () => {
  it('sends the message, and opens the conversation', async () => {
    const { find, wrapper, router, runsOf } = await openHealth()
    await find('tell-input').setValue('I slept badly')
    await find('tell-send').trigger('submit')
    await until(() => router.currentRoute.value.path === '/health/chat')
    await until(() => runsOf('nurse').length)
    expect(runsOf('nurse')[0]).toMatchObject({ prompt: '> The Health page asked: How are you feeling today?\n\nI slept badly', agent_kwargs: { conversation_id: 'jot-health-conversation' } })
    await until(() => wrapper.text().includes('Ready for review.'))
    expect(find('chat-quote').text()).toBe('The Health page asked: How are you feeling today?')
    expect(find('message-user').text()).toContain('I slept badly')
    expect(find('message-user').text()).not.toContain('>')
  })

  it('asks the question once, where the message has it already', async () => {
    const { find, runsOf } = await openHealth()
    await find('tell-input').setValue('> The Health page asked: How are you feeling today?\n\nGood')
    await find('tell-send').trigger('submit')
    await until(() => runsOf('nurse').length)
    expect(runsOf('nurse')[0].prompt).toBe('> The Health page asked: How are you feeling today?\n\nGood')
  })

  it('keeps the message when Self-Health does not answer', async () => {
    const { find, router, health } = await openHealth('/health', { failing: { '/api/nurse/history': { status: 502 } } })
    await find('tell-input').setValue('I slept badly')
    await find('tell-send').trigger('submit')
    await until(() => find('tell-error').exists())
    expect(router.currentRoute.value.path).toBe('/health')
    expect(health.draft).toBe('I slept badly')
  })
})

describe('speaking to the Nurse', () => {
  const say = async ({ find }, speech, text) => {
    await until(() => find('chat-record').exists())
    await find('chat-record').trigger('click')
    await until(() => find('chat-record').attributes('aria-label') === 'Stop recording')
    speech.hear([text, true])
    await until(() => find('recorder-words').exists())
    await find('chat-record').trigger('click')
  }

  it('saves what was said, and has the Nurse review it in the conversation', async () => {
    const speech = fakeSpeech()
    const page = await openHealth()
    await say(page, speech, 'I slept badly.')
    await until(() => page.runsOf('nurse').length)
    expect(page.router.currentRoute.value.path).toBe('/health/chat')
    expect(page.state.documents).toEqual([expect.objectContaining({ name: expect.stringMatching(/^Transcript-/), text: 'I slept badly.' })])
    expect(page.runsOf('nurse')).toEqual([expect.objectContaining({ recording_id: 'd1' })])
    // The conversation does not take the words up again.
    expect(page.find('chat-recorder').exists()).toBe(false)
  })

  it('keeps the words, for the Nurse alone, when Self-Health does not answer', async () => {
    const speech = fakeSpeech()
    const page = await openHealth('/health', { failing: { '/api/nurse/history': { status: 502 } } })
    await say(page, speech, 'I slept badly.')
    await until(() => page.find('tell-error').exists())
    expect(page.find('recorder-words').element.value).toBe('I slept badly.\n')
    expect(page.state.documents).toBeUndefined()
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('fourthought-transcript:'))).toEqual([expect.stringMatching(/^fourthought-transcript:health-nurse:/)])
  })

  it('opens the conversation, where the recording waits, while the Nurse answers something else', async () => {
    const speech = fakeSpeech()
    const page = await openHealth()
    await until(() => page.find('chat-record').exists())
    await page.find('chat-record').trigger('click')
    await until(() => page.find('chat-record').attributes('aria-label') === 'Stop recording')
    speech.hear(['I slept badly.', true])
    const nurse = useNurseStore()
    await nurse.load()
    const review = vi.spyOn(nurse, 'reviewRecording')
    nurse.running = true
    await page.find('chat-record').trigger('click')
    await until(() => page.router.currentRoute.value.path === '/health/chat')
    expect(review).not.toHaveBeenCalled()
    expect(page.state.documents).toHaveLength(1)
  })
})

describe('when agents cannot run', () => {
  it('offers the switch for private content, off, in place of the field, and the field once it is on', async () => {
    const { find, all, state } = await openHealth('/health', {
      entries: [reading('weight', 175, 1)],
      inference: { available: false, reason: 'External processing of your private content is disabled. You can change your preference in Settings.', can_configure: false }
    })
    expect(find('tell-input').exists()).toBe(false)
    expect(find('allow-external').attributes('aria-checked')).toBe('false')
    expect(useSessionStore().privateProcessing.allow_external).toBe(false)
    expect(all('trend')).toHaveLength(1)
    state.inference = { available: true, reason: '' }
    await find('allow-external').trigger('click')
    await until(() => find('tell-input').exists())
  })

  it('gives any other reason, and whom to ask', async () => {
    const { find, wrapper } = await openHealth('/health', { inference: { available: false, reason: 'Agent access is not enabled for your account.', can_configure: false } })
    expect(find('agents-reason').text()).toBe('Agent access is not enabled for your account.')
    expect(find('agents-unavailable').text()).toContain('Ask your node\'s administrator')
    expect(wrapper.find('[data-test="reading"]').exists()).toBe(false)
  })
})

describe('failures', () => {
  it('says so in the section that failed, with Retry, and keeps the others', async () => {
    const { find, state } = await openHealth('/health', { entries: [reading('weight', 175, 1)], failing: { '/api/dashboard/trackable_defs': { status: 500, error: 'Locked' } } }, { prepare: thought })
    expect(find('trends').text()).toContain('Locked')
    expect(find('lately').text()).toContain('Slept seven hours.')
    delete state.failing['/api/dashboard/trackable_defs']
    await find('section-retry').trigger('click')
    await until(() => find('trend').exists())
  })

  it('says once that Self-Health cannot be reached', async () => {
    const { all, find } = await openHealth('/health', { failing: { '/api/dashboard/trackable_defs': { status: 502 }, '/api/dashboard/trackables': { status: 502 } } })
    expect(all('unreachable')).toHaveLength(1)
    expect(find('section-error').exists()).toBe(false)
  })

  it('says why Health is refused', async () => {
    const { find, wrapper } = await openHealth('/health', { failing: { '/api/self-health/account-state': { status: 403, error: 'Not yours' } } })
    expect(find('refused').text()).toContain('Not yours')
    expect(wrapper.find('[data-test="tell-input"]').exists()).toBe(false)
  })
})

describe('trends', () => {
  const entries = [reading('weight', 176, 5), reading('weight', 174.5, 1), reading('mood', 7, 2)]

  it('charts what has two readings, and gives one as a number', async () => {
    const { all } = await openHealth('/health', { entries })
    await until(() => all('trend')[0].find('svg').exists())
    expect(all('trend').map((tile) => [tile.attributes('data-tag'), tile.find('svg').exists()])).toEqual([['weight', true], ['mood', false]])
    expect(all('trend')[0].text()).toContain('174.5 lb')
  })

  it('opens one with its chart, its readings, and what the Doctor noticed', async () => {
    const { find, all, wrapper } = await openHealth('/health/trends/weight', {
      entries: [...entries,
        reading('["fiber","weight"]', '[30,-2]', 3, { type: 'prediction', evaluate_at: stamp(-9).slice(0, 10) }),
        reading('["caffeine","stress"]', null, 3, { type: 'question', r: 0.8 }),
        reading('["weight","stress"]', null, 3, { type: 'question', r: -0.5 })]
    })
    await until(() => all('trend-reading').length === 2 && find('trend-links').exists() && all('trend-links').length)
    await until(() => find('trend-links').text().includes('When weight rises'))
    expect(all('trend-reading').map((r) => r.text())[0]).toContain('174.5 lb')
    expect(find('trend-links').text()).toContain('Fiber at 30 g → weight down about 2 lb')
    expect(find('trend-links').text()).toContain('When weight rises, stress falls, clearly')
    expect(find('trend-links').text()).not.toContain('Caffeine')
    expect(find('trend-chart').find('path').exists()).toBe(true)
    expect(wrapper.text()).not.toMatch(BANNED)
  })

  it('draws no line through readings shown as dots', async () => {
    const dots = { kind: 'attempt', aggregation: 'none', display: 'dots' }
    const { find } = await openHealth('/health/trends/weight', { entries: entries.map((e) => ({ ...e, chart: dots })) })
    await until(() => find('trend-chart').exists())
    expect(find('trend-chart').find('path').exists()).toBe(false)
    expect(find('trend-chart').findAll('circle')).toHaveLength(2)
  })
})

it('leaves nothing for the next account', async () => {
  const { health } = await openHealth('/health', { entries: [reading('weight', 175, 1)] })
  health.draft = 'Private'
  health.reset()
  expect([health.sections, health.draft, useNurseStore().proposals]).toEqual([{}, '', []])
})

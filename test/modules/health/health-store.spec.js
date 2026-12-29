import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { NODE, server } from '../../msw/server.js'
import { runNews } from 'src/modules/health/run-news.js'
import { rhizome } from '../../msw/handlers.js'
import { proposed, reading, selfHealth, stamp } from '../../msw/self-health.js'
import { atNodeOrigin, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useModulesStore } from 'src/stores/modules.js'
import { resetOnSessionChange } from 'src/stores/reset-on-session.js'
import { useHealthStore } from 'src/modules/health/stores/health.js'
import { useNurseStore } from 'src/modules/health/stores/nurse.js'
import { isBusy } from 'src/services/app-update.js'
import { useSetAsideStore } from 'src/modules/health/stores/set-aside.js'

beforeEach(() => {
  atNodeOrigin()
  vi.stubGlobal('WebSocket', undefined)
})
afterEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  await resetApp()
})

async function opened (changes) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const fake = selfHealth(changes)
  const health = useHealthStore()
  await health.loadAll()
  return { ...fake, health, nurse: useNurseStore() }
}
const approvals = (calls) => calls.filter((c) => c.path.endsWith('/approve'))
/** Proposes what each prompt says it is. */
const honest = ({ prompt }) => {
  const [, tag, value] = /^My (\w+) is ([\d.]+)/.exec(prompt) ?? []
  return tag ? [proposed(tag, value)] : []
}

describe('loading', () => {
  it('reads every section, and writes and runs nothing', async () => {
    const { health, calls } = await opened({ entries: [reading('weight', 175, 1)] })
    expect(Object.values(health.sections).every((s) => !s.loading && !s.error)).toBe(true)
    expect(health.tracked.map((t) => t.tag)).toEqual(['weight'])
    expect(health.canRun).toBe(true)
    expect(calls).toEqual([])
  })

  it('leaves the rest when one section fails, and keeps what it had', async () => {
    const { health, state } = await opened({ entries: [reading('weight', 175, 1)] })
    state.failing['/api/dashboard/trackables'] = { error: 'Locked' }
    await health.loadAll()
    expect(health.sections.readings.error.message).toBe('Locked')
    expect(health.data('readings')).toHaveLength(1)
    expect(health.sections.reports.error).toBeNull()
  })

  it('takes the page away when Self-Health refuses the account', async () => {
    const hide = vi.spyOn(useModulesStore(), 'hide')
    const { health } = await opened({ failing: { '/api/self-health/account-state': { status: 403, error: 'No health workspace for you' } } })
    expect(health.refused).toBe('No health workspace for you')
    expect(hide).toHaveBeenCalledWith('health')
    expect(health.sections.readings).toBeUndefined()
  })
})

describe('saveReading', () => {
  it('has the Nurse propose the value, and approves exactly that', async () => {
    const { health, calls, runsOf, nurse } = await opened({ nurse: honest })
    expect(await health.saveReading('heartRate', '62')).toBe(true)
    expect(runsOf('nurse')).toEqual([{ prompt: 'My heartRate is 62 bpm right now.', agent_kwargs: { history: [], conversation_id: 'jot-health-conversation' } }])
    expect(approvals(calls).map((c) => c.body)).toEqual([{ conversation_id: 'jot-health-conversation', expected_scores: [0.95, 0] }])
    expect(health.saving).toEqual({})
    await vi.waitFor(() => expect(health.tracked.map((t) => t.latest.value)).toEqual([62]))
    // It is not part of the conversation.
    expect(nurse.messages).toEqual([])
    expect(nurse.proposals).toEqual([])
  })

  it.each([
    ['another number', () => [proposed('heartRate', 26)]],
    ['two readings', () => [proposed('heartRate', 62), proposed('heartRate', 62)]],
    ['another thing', () => [proposed('stress', 62)]]
  ])('approves nothing when the Nurse proposes %s, and shows it', async (_name, answer) => {
    const { health, calls, nurse } = await opened({ nurse: answer })
    expect(await health.saveReading('heartRate', 62)).toBe(false)
    expect(approvals(calls)).toEqual([])
    expect(health.saving.heartRate).toMatchObject({ value: 62, busy: false, error: { kind: 'review' } })
    expect(nurse.proposals.length).toBeGreaterThan(0)
    expect(nurse.proposals[0]).toMatchObject({ kind: 'trackable', queued: true })
  })

  it('keeps the value when the Nurse proposes nothing, or its run fails', async () => {
    const { health, state } = await opened()
    await health.saveReading('heartRate', 62)
    expect(health.saving.heartRate).toMatchObject({ value: 62, error: { kind: 'unrecorded', message: 'Ready for review.' } })
    state.nurse = () => { throw new Error('No model') }
    await health.saveReading('heartRate', 62)
    expect(health.saving.heartRate).toMatchObject({ value: 62, error: { message: 'No model' } })
  })

  it('shows a proposal it could not approve', async () => {
    const { health, nurse } = await opened({ nurse: honest, failing: { approve: 'Entry could not be staked' } })
    expect(await health.saveReading('heartRate', 62)).toBe(false)
    expect(health.saving.heartRate.error.message).toBe('Entry could not be staked')
    await vi.waitFor(() => expect(nurse.proposals).toHaveLength(1))
  })

  it('counts one already recorded where the Nurse saves without asking', async () => {
    const { health, calls } = await opened({ nurse: (body) => honest(body).map((p) => ({ ...p, status: 'staked', record_id: 9 })), review: false })
    expect(await health.saveReading('heartRate', 62)).toBe(true)
    expect(approvals(calls)).toEqual([])
  })

  it('takes one at a time, so each proposal is matched to its own run', async () => {
    let under = 0
    let most = 0
    const { health, calls } = await opened({
      nurse: async (body) => {
        most = Math.max(most, ++under)
        await new Promise((resolve) => setTimeout(resolve, 20))
        under--
        return honest(body)
      }
    })
    expect(await Promise.all([health.saveReading('heartRate', 62), health.saveReading('weight', 175)])).toEqual([true, true])
    expect(most).toBe(1)
    expect(calls.map((c) => c.path.split('/').at(-1))).toEqual(['run', 'approve', 'run', 'approve'])
  })

  it('waits for the conversation, and the conversation for it', async () => {
    const order = []
    const { health, nurse } = await opened({
      nurse: async (body) => {
        order.push(`start ${body.prompt.slice(0, 2)}`)
        await new Promise((resolve) => setTimeout(resolve, 20))
        order.push(`end ${body.prompt.slice(0, 2)}`)
        return honest(body)
      }
    })
    await nurse.load()
    const first = nurse.send('Hi')
    await vi.waitFor(() => expect(nurse.running).toBe(true))
    const second = health.saveReading('heartRate', 62)
    await vi.waitFor(() => expect(order).toContain('start My'), 4000)
    const third = nurse.send('Oh')
    await Promise.all([first, second, third])
    expect(order).toEqual(['start Hi', 'end Hi', 'start My', 'end My', 'start Oh', 'end Oh'])
  })

  it.each([
    ['stopped', (nurse) => nurse.stop()],
    ['of an account that left', () => useSessionStore().expire()]
  ])('never sends a waiting message %s', async (_name, end) => {
    let answer
    const { health, nurse, runsOf } = await opened({ nurse: () => new Promise((resolve) => { answer = resolve }) })
    const stop = resetOnSessionChange()
    await nurse.load()
    health.saveReading('heartRate', 62)
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    const sent = nurse.send('My secret')
    await vi.waitFor(() => expect(nurse.messages).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 30))
    await end(nurse)
    answer([])
    await sent
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(runsOf('nurse').map((r) => r.prompt)).toEqual(['My heartRate is 62 bpm right now.'])
    stop()
  })

  it('says so when the Nurse saved something else without asking', async () => {
    const { health } = await opened({ nurse: () => [{ ...proposed('heartRate', 26), status: 'staked', record_id: 9 }], review: false })
    expect(await health.saveReading('heartRate', 62)).toBe(false)
    expect(health.saving.heartRate.error.kind).toBe('recorded')
  })

  it('keeps a new version of Jot waiting until it is done', async () => {
    let answer
    const { health } = await opened({ nurse: () => new Promise((resolve) => { answer = resolve }) })
    const saving = health.saveReading('heartRate', 62)
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    expect(isBusy()).toBe(true)
    answer([proposed('heartRate', 62)])
    await saving
    await vi.waitFor(() => expect(isBusy()).toBe(false))
    health.draft = 'I slept'
    await vi.waitFor(() => expect(isBusy()).toBe(true))
    health.draft = ''
    await vi.waitFor(() => expect(isBusy()).toBe(false))
  })

  it('approves nothing, and shows nothing, once another account signed in', async () => {
    let answer
    const { health, calls, nurse } = await opened({ nurse: () => new Promise((resolve) => { answer = resolve }) })
    const stop = resetOnSessionChange()
    const saving = health.saveReading('heartRate', 62)
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    useSessionStore().expire()
    answer([proposed('heartRate', 62)])
    expect(await saving).toBe(false)
    expect(approvals(calls)).toEqual([])
    expect(health.saving).toEqual({})
    expect(nurse.proposals).toEqual([])
    stop()
  })
})

const prediction = (extra) => reading('["fiber","weight"]', '[30,-2]', 14, { type: 'prediction', speaker: 'doctor', evaluate_at: stamp(1).slice(0, 10), ...extra })

describe('answerPrediction', () => {
  it('tells the Nurse what was done, once, and remembers it on this device', async () => {
    const { health, runsOf } = await opened({ entries: [prediction({ timestamp: '2026-12-08T09:00:00', evaluate_at: '2026-12-20' }), reading('weight', 176, 40)] })
    const [due] = health.due
    expect(due).toMatchObject({ action: 'fiber', outcome: 'weight' })
    await health.answerPrediction(due, 'some')
    expect(runsOf('nurse').map((r) => r.prompt)).toEqual([
      'Between December 8, 2026 and December 20, 2026, I kept fiber at about 30 g some of the time.'
    ])
    expect(health.due).toEqual([])
    await health.loadAll()
    expect(health.due).toEqual([])
  })

  it('keeps the question when that fails', async () => {
    const { health } = await opened({ entries: [prediction(), reading('weight', 176, 15)], nurse: () => { throw new Error('No model') } })
    const [due] = health.due
    await health.answerPrediction(due, 'yes')
    expect(health.due).toHaveLength(1)
    expect(health.answering[due.id]).toMatchObject({ value: 'yes', busy: false, error: { message: 'No model' } })
  })
})

describe('proposals put away', () => {
  const mood = () => ({ id: 'p-a', status: 'pending', created_at: stamp(1), ...proposed('mood', 7) })
  const kept = () => Object.keys(localStorage).filter((k) => k.startsWith('jot-health-hidden:'))
  const ids = (nurse) => nurse.proposals.map((p) => p.id)

  it('are hidden here while that can be undone, then gone from every device', async () => {
    const { nurse, state } = await opened({ proposals: [mood(), { ...mood(), id: 'p-b' }] })
    const setAside = useSetAsideStore()
    await nurse.loadProposals()
    await nurse.discardProposal('p-a')
    expect(ids(nurse)).toEqual(['p-b'])
    // Read again meanwhile, it stays hidden, and on offer.
    await nurse.loadProposals()
    expect(ids(nurse)).toEqual(['p-b'])
    expect(state.proposals[0].status).toBe('pending')
    setAside.undo()
    await nurse.loadProposals()
    expect(ids(nurse)).toEqual(['p-a', 'p-b'])
    expect(kept()).toEqual([])

    // The next one put away makes the last final.
    await nurse.discardProposal('p-a')
    await nurse.discardProposal('p-b')
    await vi.waitFor(() => expect(state.proposals.map((p) => p.status)).toEqual(['dismissed', 'pending']))
    expect(setAside.last).toEqual(['p-b'])
    await setAside.settle()
    expect(state.proposals[1].status).toBe('dismissed')
    expect(kept()).toEqual([])
  })

  it('are dismissed before the Nurse is asked anything', async () => {
    const { nurse, health, state, calls } = await opened({ proposals: [mood(), { ...mood(), id: 'p-b' }] })
    await nurse.load()
    await vi.waitFor(() => expect(ids(nurse)).toHaveLength(2))
    const order = () => calls.map((c) => c.path.split('/').at(-1)).filter((name) => ['dismiss', 'run'].includes(name))
    await nurse.discardProposal('p-a')
    await nurse.send('What next?')
    expect(order()).toEqual(['dismiss', 'run'])
    await nurse.discardProposal('p-b')
    await health.saveReading('mood', 5)
    expect(order()).toEqual(['dismiss', 'run', 'dismiss', 'run'])
    expect(state.proposals.slice(0, 2).map((p) => p.status)).toEqual(['dismissed', 'dismissed'])
  })

  it('stay hidden here when Self-Health does not dismiss them, until it does', async () => {
    const { nurse, state } = await opened({ proposals: [mood()] })
    await nurse.loadProposals()
    state.failing.dismiss = 'Busy'
    await nurse.discardProposal('p-a')
    await useSetAsideStore().settle()
    expect(kept()).toHaveLength(1)
    state.failing = {}
    await nurse.loadProposals()
    expect(ids(nurse)).toEqual([])
    await vi.waitFor(() => expect(kept()).toEqual([]))
    expect(state.proposals[0].status).toBe('dismissed')
  })

  it('are hidden on this device where Self-Health cannot dismiss, and dismissed once it can', async () => {
    const { nurse, state } = await opened({ proposals: [mood()], dismissals: false })
    const setAside = useSetAsideStore()
    await nurse.loadProposals()
    await nurse.discardProposal('p-a')
    await setAside.settle()
    await nurse.loadProposals()
    expect(ids(nurse)).toEqual([])
    expect(kept()).toHaveLength(1)
    state.dismissals = true
    await nurse.loadProposals()
    expect(ids(nurse)).toEqual([])
    await vi.waitFor(() => expect(kept()).toEqual([]))
    expect(state.proposals[0].status).toBe('dismissed')
  })

  it('are forgotten once no longer waiting', async () => {
    const { nurse, state } = await opened({ proposals: [mood()], dismissals: false })
    await nurse.loadProposals()
    await nurse.discardProposal('p-a')
    state.proposals[0].status = 'staked'
    await nurse.loadProposals()
    expect(kept()).toEqual([])
  })

  it('touch nothing of an account that came meanwhile', async () => {
    const { nurse } = await opened({ proposals: [mood()] })
    const setAside = useSetAsideStore()
    await nurse.loadProposals()
    await nurse.discardProposal('p-a')
    const settled = setAside.settle()
    setAside.reset()
    await settled
    expect(kept()).toHaveLength(1)
  })
})

describe('runs of the Doctor and the Specialist', () => {
  it('follows one to its end, then reads what it made', async () => {
    const { health, state, runsOf } = await opened({ result: { status: 'running' } })
    const run = health.startRun('doctor')
    await vi.waitFor(() => expect(sessionStorage.length).toBe(1))
    expect(health.next).toEqual({ kind: 'run', agent: 'doctor' })
    state.reports.unshift({ filename: 'r.json', timestamp: stamp(0), report: { context_summary: 'Steady.', predictions: [], statements: [], questions: [] } })
    state.result = { status: 'completed', result: { report: {} } }
    await run
    expect(runsOf('doctor')).toEqual([{ agent_kwargs: {} }])
    expect(health.data('reports').latest.report.context_summary).toBe('Steady.')
    expect(sessionStorage.length).toBe(0)
    expect(health.next).toBeNull()
  })

  it('finds a run again after a reload, and lets go of one the server forgot', async () => {
    const { health, state } = await opened({ result: { status: 'running' } })
    health.startRun('doctor')
    await vi.waitFor(() => expect(sessionStorage.length).toBe(1))
    health.reset()
    await health.loadAll()
    expect(health.runs.doctor.busy).toBe(true)
    state.result = { status: 'completed', result: { report: {} } }
    await vi.waitFor(() => expect(health.runs.doctor.busy).toBe(false), 3000)

    sessionStorage.setItem(`jot-health-run-doctor:${useSessionStore().nodeUrl}\nspk-alice`, '"gone"')
    await health.loadAll()
    await vi.waitFor(() => expect(health.runs.doctor).toMatchObject({ busy: false, error: null }))
    expect(sessionStorage.length).toBe(0)
  })

  it('says why one failed, and leaves the story alone for a while after any try', async () => {
    const week = [0, 1, 2, 3, 4, 5, 6].map((d) => reading('mood', 6, d))
    const { health } = await opened({
      entries: week,
      reports: [{ filename: 'r.json', timestamp: stamp(0), report: { questions: [] } }],
      result: { status: 'failed', error: 'Out of budget' }
    })
    expect(health.next).toEqual({ kind: 'story', days: 7 })
    await health.startRun('specialist', { mode: 'balanced', notes: 'n' })
    expect(health.runs.specialist).toMatchObject({ busy: false, error: { message: 'Out of budget' } })
    expect(health.next).toBeNull()
  })
})

describe('how a run ended', () => {
  it.each([
    ['doctor', { report: null }, 'doctorIncomplete'],
    ['doctor', { report: {} }, 'doctorDone'],
    ['specialist', { submission: { outcome: 'conflict' } }, 'storyConflict'],
    ['specialist', { submission: null }, 'storyIncomplete'],
    ['specialist', { submission: { outcome: 'updated' } }, null]
  ])('%s with %j says %s', async (agent, result, news) => {
    const { health } = await opened({ result: { status: 'completed', result } })
    await health.startRun(agent)
    expect(runNews(agent, health.runs[agent])).toBe(news)
  })
})

describe('the server', () => {
  it('did not answer when a page comes back instead', async () => {
    const { health, state } = await opened({ entries: [reading('weight', 175, 1)] })
    server.use(http.get(`${NODE}/apps/self-health/api/dashboard/trackables`, () => new HttpResponse('<!DOCTYPE html>', { headers: { 'content-type': 'text/html' } })))
    await health.load('readings')
    expect(health.unreachable).toBe(true)
    expect(health.data('readings')).toHaveLength(state.entries.length)
  })

  it('names each account\'s own Nurse, whose private thoughts are the person\'s', async () => {
    const { health } = await opened()
    const thought = (extra) => ({ timestamp: stamp(1), tier: 'private', speaker_id: 'x', ...extra })
    rhizome.state.entries = [
      thought({ id: 1, username: 'nurse [0a1b2c3d4e5f]' }), thought({ id: 2, username: 'nurse' }), thought({ id: 3, username: 'nursery' }), thought({ id: 4, username: 'nurse [0a]', tier: 'public' }),
      thought({ id: 5, username: 'Bob', tier: 'global' }), thought({ id: 6, speaker_id: 'spk-alice', username: 'Alice', tier: 'global' }), thought({ id: 7, speaker_id: 'spk-alice', username: 'Alice' })
    ].map((e) => ({ ...rhizome.state.entries[0], domain: 'health', ...e }))
    await health.load('lately')
    expect(health.data('lately').map((e) => e.id).sort()).toEqual([1, 2, 6, 7])
  })
})

describe('what stays on this device', () => {
  it('is never anything said or measured', async () => {
    const { health, nurse } = await opened({ nurse: () => [proposed('heartRate', 26), { kind: 'thought', payload: { thought: 'Secret headache.', type: 'reflection', verity: 1, valence: 0 } }] })
    await nurse.load()
    await nurse.send('I have a secret headache')
    await health.saveReading('heartRate', 62)
    nurse.keepEdits(nurse.proposals[0].id, { thought: 'Secret edit' }, true)
    await nurse.discardProposal(nurse.proposals[0].id)
    const all = JSON.stringify([{ ...localStorage }, { ...sessionStorage }].map((s) => Object.entries(s)))
    expect(all).not.toMatch(/secret|heartRate|62|26/i)
    expect(localStorage.length).toBeGreaterThan(0)
  })
})

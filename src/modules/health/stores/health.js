import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { holdUpdate } from 'src/services/app-update.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { followRun, runSocketUrl } from 'src/services/runs.js'
import { useModulesStore } from 'src/stores/modules.js'
import { useSessionStore } from 'src/stores/session.js'
import { CONVERSATION, useHealthApi } from '../api.js'
import { keep, kept } from '../device.js'
import { isOwn, ownQueries } from '../own.js'
import { PREFIX } from '../prefix.js'
import { duePredictions, matchingReading, nextStep, numeric, openQuestions, trends, untracked as untrackedOf, when } from '../rules.js'
import { NURSE_SOCKET, quietly, resetQueue, useNurseDocumentsStore, useNurseEventsStore, useNurseStore } from './nurse.js'
import { useSetAsideStore } from './set-aside.js'
import { useOwnThoughtsStore } from './own-thoughts.js'

const AGENTS = ['doctor', 'specialist']
// How long to keep asking after a field's run while the server is out of reach.
const FIELD_PATIENCE_MS = 60_000
const newestFirst = (a, b) => when(b.timestamp) - when(a.timestamp)

// What the page is made of, each read on its own.
const SECTIONS = {
  definitions: (api) => api.definitions(),
  readings: async (api) => (await Promise.all(['statement', 'reflection'].map((type) => api.entries({ type })))).flat().sort(newestFirst),
  predictions: (api) => api.entries({ type: 'prediction' }),
  correlations: (api) => api.entries({ type: 'question' }),
  reports: async (api) => {
    const [list, latest] = await Promise.all([api.reports(), api.report()])
    return { list, latest: latest?.report ? latest : null }
  },
  story: async (api) => {
    const versions = await api.versions()
    return { ...versions, active: await api.document(versions.active_version) }
  },
  // Only the person's own, and their Nurse's.
  lately: async () => {
    const { list } = useRhizome()
    const found = await Promise.all(ownQueries().map(async (query) => (await list({ limit: 100, ...query })).entries))
    return [...new Map(found.flat().filter(isOwn).map((e) => [e.id, e])).values()].sort(newestFirst)
  }
}

// Only the page about one trend shows correlations, and asks for them itself.
const PAGE = Object.keys(SECTIONS).filter((name) => name !== 'correlations')

const failure = (err) => ({ kind: err?.kind ?? 'server', status: err?.status ?? 0, message: err?.message ?? String(err) })
/** Whether a failure means Self-Health did not answer: no network, or the proxy found it stopped. */
export const unanswered = (error) => error?.kind === 'network' || [502, 503, 504].includes(error?.status)
// What a new thing to track is, as its readings combine and are drawn.
const KINDS = {
  measurement: { kind: 'measurement', aggregation: 'none', display: 'trend' },
  rating: { kind: 'rating', aggregation: 'none', display: 'trend' },
  amount: { kind: 'amount', aggregation: 'sum', display: 'bars' },
  session: { kind: 'session', aggregation: 'sum', display: 'trend' }
}
const day = (time) => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(time)
const ANSWERS = {
  yes: (what) => `I kept ${what}.`,
  some: (what) => `I kept ${what} some of the time.`,
  no: (what) => `I did not keep ${what}.`
}

/**
 * What the Health pages show and do, all of it for the signed-in account.
 *
 * `sections` holds each part as `{ data, loading, error }`, so one that fails
 * leaves the rest. `saveReading()` and `answerPrediction()` tell the Nurse in
 * a sentence, one at a time, outside the conversation; `startRun()` has the
 * Doctor or the Specialist work. Nothing here starts a run by itself.
 * `reset()` forgets everything and drops every answer still out.
 */
export const useHealthStore = defineStore('health', () => {
  const sections = ref({})
  const histories = ref({})
  // Why Self-Health turned this account away, or null.
  const refused = ref(null)
  // Readings on their way, by tag, and answers, by prediction: `{ value, busy, error }`.
  const saving = ref({})
  const answering = ref({})
  const answered = ref([])
  const storyTried = ref(null)
  // What is being written to the Nurse on the Health page, until it is sent.
  const draft = ref('')
  // The Doctor's and the Specialist's last runs: `{ busy, steps, error, outcome }`.
  const runs = ref({})
  let epoch = 0
  let asked = 0

  const inSession = () => {
    const started = epoch
    return () => started === epoch
  }
  const data = (name) => sections.value[name]?.data ?? null

  /** Reads into `target[key]`, keeping what was there when it fails. The last call wins. */
  async function read (target, key, ask) {
    const valid = inSession()
    const turn = ++asked
    const set = (changes) => { target.value = { ...target.value, [key]: { data: null, error: null, ...target.value[key], ...changes } } }
    set({ loading: true, turn })
    try {
      const result = await ask()
      if (valid() && target.value[key].turn === turn) set({ data: result, error: null, loading: false })
    } catch (err) {
      if (valid() && target.value[key].turn === turn) set({ error: failure(err), loading: false })
    }
  }

  const load = (...names) => Promise.all(names.map((name) => read(sections, name, () => SECTIONS[name](useHealthApi()))))
  const loadHistory = (tag) => read(histories, tag, () => useHealthApi().history(tag))

  /** Reads whether agents can run for this account, and why not. */
  const loadState = () => read(sections, 'state', () => useHealthApi().state())

  // The switch for private content, here or in Settings, decides whether agents can work.
  watch(() => useSessionStore().privateProcessing?.allow_external, (now, before) => {
    if (before !== undefined && now !== undefined && sections.value.state) loadState()
  })

  /** Reads everything for the page, first the account, which makes its workspace. */
  async function loadAll () {
    const valid = inSession()
    answered.value = kept('answered') ?? []
    storyTried.value = kept('story-tried')
    await loadState()
    if (!valid()) return
    const { error } = sections.value.state
    if (error?.status === 403) {
      refused.value = error.message
      useModulesStore().hide('health')
      return
    }
    for (const agent of AGENTS) resume(agent)
    await Promise.all([load(...PAGE), useNurseStore().loadProposals()])
  }

  /** Reads again what a new record changes. */
  function recorded (tag) {
    if (tag && histories.value[tag]) loadHistory(tag)
    return load('definitions', 'readings', 'lately')
  }

  /** Adds something to track: `kind` is measurement, rating, amount, or session. Rejects with the server's refusal. */
  async function startTracking ({ tag, description, unit, kind }) {
    await useHealthApi().createDefinition({
      tag, description, unit: unit || null, category: kind === 'rating' ? 'subjective' : 'measured', chart_defaults: KINDS[kind]
    })
    await load('definitions')
  }

  const definition = (tag) => (data('definitions') ?? []).find((d) => d.tag === tag) ?? null
  const inference = computed(() => data('state')?.inference ?? null)
  const unreachable = computed(() => Object.values(sections.value).some((s) => !s.loading && unanswered(s.error)))
  const canRun = computed(() => inference.value?.available === true)

  /** Tells the Nurse `prompt` outside the conversation. Resolves `{ before, after, said }`, or null once the session ended. */
  const tell = (prompt, valid, then) => quietly(async () => {
    const api = useHealthApi()
    // The Nurse is to know what was put away before it answers.
    await useSetAsideStore().settle()
    if (!valid()) return null
    const before = (await api.proposals()).entries
    if (!valid()) return null
    const id = await api.run('nurse', { prompt, agent_kwargs: { history: [], conversation_id: CONVERSATION } })
    const result = await followRun({ url: runSocketUrl(NURSE_SOCKET, id), status: () => api.status('nurse', id), valid, patience: FIELD_PATIENCE_MS })
    if (!result || !valid()) return null
    const after = (await api.proposals()).entries
    if (!valid()) return null
    return then({ api, before, after, said: result.response ?? '' })
  }, valid)

  const without = (all, key) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== String(key)))

  /**
   * Records `value` for `tag`: the Nurse proposes it, and as the person just
   * typed it, it is approved for them, but only when the proposal is exactly
   * that. Anything else waits for them to see. Resolves whether it was saved.
   */
  async function saveReading (tag, value) {
    if (numeric(value) === null || saving.value[tag]?.busy) return false
    const valid = inSession()
    const set = (state) => { saving.value = { ...saving.value, [tag]: { value, busy: false, error: null, ...state } } }
    set({ busy: true })
    const unit = definition(tag)?.unit
    try {
      const saved = await tell(`My ${tag} is ${value}${unit ? ` ${unit}` : ''} right now.`, valid, async ({ api, before, after, said }) => {
        const match = matchingReading(before, after, tag, value, Date.now())
        if (match?.status === 'pending') await api.approve(match.id, match.payload)
        const had = new Set(before.map((e) => e.id))
        const fresh = after.filter((e) => !had.has(e.id))
        const kind = !fresh.length ? 'unrecorded' : fresh.some((e) => e.status === 'pending') ? 'review' : 'recorded'
        return { match, said, kind }
      })
      if (!valid() || !saved) return false
      await useNurseStore().loadProposals()
      if (!valid()) return false
      if (!saved.match) {
        set({ error: { kind: saved.kind, message: saved.said } })
        if (saved.kind === 'recorded') recorded(tag)
        return false
      }
      saving.value = without(saving.value, tag)
      recorded(tag)
      return true
    } catch (err) {
      if (!valid()) return false
      set({ error: failure(err) })
      // One that could not be approved waits for the person.
      useNurseStore().loadProposals()
      return false
    }
  }

  /** Puts `prediction` away on this device, telling no one. */
  function skipPrediction ({ id }) {
    answered.value = [...answered.value, id]
    keep('answered', answered.value)
    answering.value = without(answering.value, id)
  }

  /** Tells the Nurse whether the person did what `prediction` is about: 'yes', 'some', or 'no'. */
  async function answerPrediction (prediction, answer) {
    const { id, action, amount, made, due } = prediction
    if (answering.value[id]?.busy) return false
    const valid = inSession()
    const set = (state) => { answering.value = { ...answering.value, [id]: { value: answer, busy: false, error: null, ...state } } }
    set({ busy: true })
    const unit = definition(action)?.unit
    try {
      const told = await tell(
        `Between ${day(made)} and ${day(due)}, ${ANSWERS[answer](`${action} at about ${amount}${unit ? ` ${unit}` : ''}`)}`,
        valid, () => true)
      if (!valid() || !told) return false
      skipPrediction(prediction)
      useNurseStore().loadProposals()
      recorded()
      return true
    } catch (err) {
      if (valid()) set({ error: failure(err) })
      return false
    }
  }

  const setRun = (agent, state) => { runs.value = { ...runs.value, [agent]: { busy: false, steps: [], error: null, outcome: null, ...runs.value[agent], ...state } } }
  const runKey = (agent) => `run-${agent}`

  /** How a run that ended by itself came out: an agent can end without handing anything in. */
  const outcomeOf = (agent, result) => (agent === 'doctor' ? (result.report ? 'done' : 'incomplete') : result.submission?.outcome ?? 'incomplete')

  async function follow (agent, id) {
    const valid = inSession()
    try {
      const result = await followRun({
        url: runSocketUrl(`${PREFIX}/ws/${agent}/`, id),
        status: () => useHealthApi().status(agent, id),
        valid,
        // It works on for minutes, through a phone's sleep or a restart of the proxy.
        patience: Infinity,
        onEvent: (event) => {
          if (event.type === 'tool_call') setRun(agent, { steps: [...runs.value[agent].steps, event.description || event.tool] })
        }
      })
      if (!valid()) return
      setRun(agent, { busy: false, outcome: result && outcomeOf(agent, result) })
    } catch (err) {
      if (!valid()) return
      // The server no longer knows the run (it started again): what it saved, if anything, shows.
      setRun(agent, { busy: false, error: err?.status === 404 ? null : failure(err) })
    }
    keep(runKey(agent), null, 'sessionStorage')
    await load(...(agent === 'doctor' ? ['reports', 'predictions', 'definitions'] : ['story']))
  }

  /** Follows the run this tab started before it was reloaded, if there is one. */
  function resume (agent) {
    const id = kept(runKey(agent), 'sessionStorage')
    if (!id || runs.value[agent]?.busy) return
    setRun(agent, { busy: true, id })
    follow(agent, id)
  }

  /** Has `agent` ('doctor' or 'specialist') work, with `agent_kwargs` of its own (notes, mode). Resolves when it ends. */
  async function startRun (agent, agent_kwargs = {}) {
    if (runs.value[agent]?.busy) return
    const valid = inSession()
    setRun(agent, { busy: true, id: null, steps: [], error: null, outcome: null })
    try {
      const id = await useHealthApi().run(agent, { agent_kwargs })
      if (!valid()) return
      setRun(agent, { id })
      keep(runKey(agent), id, 'sessionStorage')
      if (agent === 'specialist') triedStory()
    } catch (err) {
      if (valid()) setRun(agent, { busy: false, error: failure(err) })
      return
    }
    await follow(agent, runs.value[agent].id)
  }

  /** Asks the server to stop `agent`'s run; it ends when the server says so. */
  async function stopRun (agent) {
    const { id } = runs.value[agent] ?? {}
    if (id) await useHealthApi().cancel(agent, id).catch(() => {})
  }

  /** Forgets how `agent`'s last run ended, once the person has seen it. */
  const clearRun = (agent) => { if (!runs.value[agent]?.busy) runs.value = without(runs.value, agent) }

  /** Saves again what report `filename` found, where that failed. Rejects with why it could not. */
  async function retryReport (filename) {
    await useHealthApi().retryReport(filename)
    await load('reports', 'predictions')
  }

  function triedStory () {
    storyTried.value = new Date().toISOString()
    keep('story-tried', storyTried.value)
  }

  /** Approves or dismisses the draft, or restores version `version`. Rejects with why it could not, after reading the story again. */
  async function reviewStory (action, version) {
    const api = useHealthApi()
    const { active_version } = data('story')
    try {
      await (action === 'restore' ? api.restore(version, active_version) : api.review(action, version, active_version))
      if (action === 'dismiss') triedStory()
    } finally {
      await load('story')
    }
  }

  const questions = computed(() => openQuestions(data('reports')?.latest, data('readings') ?? []))
  const due = computed(() => duePredictions(data('predictions') ?? [], answered.value, Date.now(), data('readings') ?? [], data('definitions') ?? []))
  const tracked = computed(() => trends(data('definitions') ?? [], data('readings') ?? []))
  const untracked = computed(() => untrackedOf(data('definitions') ?? []))

  /** The times of what the person recorded. */
  const records = computed(() => [...(data('readings') ?? []), ...(data('lately') ?? [])]
    .map((e) => when(e.timestamp)).filter((time) => !Number.isNaN(time)))

  const time = (stamp) => { const t = when(stamp); return Number.isNaN(t) ? null : t }
  /** The one suggestion to show (`nextStep`), once all it depends on is known. */
  const next = computed(() => {
    if (!['readings', 'reports', 'story', 'lately'].every(data)) return null
    const { draft, active } = data('story')
    return nextStep({
      draft: Boolean(draft),
      run: AGENTS.find((agent) => runs.value[agent]?.busy) ?? null,
      reports: data('reports').list.map((r) => time(r.timestamp)).filter((t) => t !== null),
      records: records.value,
      story: Boolean(active?.case_study?.trim()),
      storyAt: time(active?.created_at),
      storyTried: time(storyTried.value)
    }, Date.now())
  })

  // A reload now would lose what is being recorded, or written. The Doctor's
  // and the Specialist's runs are found again after one.
  watch(
    () => Boolean(draft.value.trim()) || useNurseStore().running || [saving, answering].some((all) => Object.values(all.value).some((s) => s.busy)),
    (on) => holdUpdate('health', on)
  )

  function reset () {
    epoch++
    resetQueue()
    sections.value = {}
    histories.value = {}
    refused.value = null
    saving.value = {}
    answering.value = {}
    answered.value = []
    storyTried.value = null
    draft.value = ''
    runs.value = {}
    useNurseStore().reset()
    useNurseDocumentsStore().reset()
    useNurseEventsStore().reset()
    useSetAsideStore().reset()
    useOwnThoughtsStore().reset()
  }

  return {
    sections, histories, refused, saving, answering, runs, draft, inference, canRun, unreachable, questions, due, tracked, untracked, records, next,
    data, definition, load, loadState, loadAll, loadHistory, startTracking, recorded, saveReading, answerPrediction, skipPrediction, startRun, stopRun, clearRun, retryReport, reviewStory, reset
  }
})

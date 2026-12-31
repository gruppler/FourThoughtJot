import { HttpResponse, http } from 'msw'
import { NODE, server } from './server.js'

const BASE = `${NODE}/apps/self-health`
const chart = (kind, aggregation, display) => JSON.stringify({ kind, aggregation, display })

export const stamp = (daysAgo, now = Date.now()) => new Date(now - daysAgo * 24 * 3600 * 1000).toISOString()

let nextId = 1
/** A row of `trackable_logs`, as Self-Health lists it. */
export const reading = (tag, value, daysAgo = 0, extra = {}) =>
  ({ id: nextId++, type: 'statement', speaker: 'spk-alice', tag, value: String(value), timestamp: stamp(daysAgo), reasoning: '', verity: 0.9, valence: 0, references: [], ...extra })

const definition = (tag, unit, defaults, description = `About ${tag}.`) =>
  ({ tag, unit, description, category: 'measured', chart_defaults_json: defaults, chart_review: 'reviewed', chart_revision: 1 })

/**
 * Serves a fake Self-Health for alice under its prefix, from a state that
 * tests change. `state.nurse(body)` answers a Nurse run: what it proposes
 * (`[{ kind, payload }]`), or a thrown error to fail it. `calls` lists the
 * writes, `{ path, body }`.
 */
export function selfHealth (changes = {}) {
  const state = {
    inference: { available: true, reason: '', can_configure: false },
    definitions: [
      definition('weight', 'lb', chart('measurement', 'none', 'trend')),
      definition('heartRate', 'bpm', chart('measurement', 'none', 'trend')),
      definition('mood', null, chart('rating', 'none', 'trend')),
      definition('stress', null, chart('rating', 'none', 'trend')),
      definition('fiber', 'g', chart('daily_total', 'latest', 'bars'))
    ],
    entries: [],
    // Newest first: `{ filename, timestamp, report, status }`.
    reports: [],
    story: { active_version: 'health_mark_1', draft: null, versions: [{ version: 'health_mark_1', case_study: '', approved: true, mode: 'baseline' }] },
    review: true,
    // Whether it can dismiss a proposal; an older one cannot.
    dismissals: true,
    proposals: [],
    messages: [],
    revision: 0,
    // Nurse runs begun on another device, and the one answering the conversation: undefined where an older one cannot say.
    runs: [],
    answering: undefined,
    // The ids of the runs whose status was asked for.
    asked: [],
    account: 'acct-alice',
    nurse: () => [],
    // Self-Health's own model settings, as `/api/inference` keeps them.
    models: {
      settings: { revision: 0, mode: 'legacy', selected_profile: null, profiles: {}, providers: [{ id: 'chatgpt', name: 'ChatGPT', connections: [] }], browser_signin_available: false },
      catalog: [{ id: 'gpt-6-sol', name: 'GPT-6 Sol', tools: true }, { id: 'claude-opus-5-5', name: 'Opus 5.5', tools: true }]
    },
    // The run's status for the Doctor and the Specialist.
    result: (agent) => ({ status: 'completed', result: agent === 'doctor' ? { report: {} } : { submission: { outcome: 'updated' } } }),
    failing: {},
    ...changes
  }
  const calls = []
  const runs = Object.fromEntries(state.runs.map((r) => [r.run_id, {}]))
  let run = 0
  const wrote = async (request) => {
    const body = await request.json()
    calls.push({ path: new URL(request.url).pathname.slice('/apps/self-health'.length), body })
    return body
  }
  const isReading = (e) => ['statement', 'reflection'].includes(e.type)
  const handlers = {
    'GET /api/account': () => ({ authenticated: true, account: { account_id: state.account } }),
    'GET /api/self-health/account-state': () => ({ account_id: 'acct-alice', inference: state.inference, models: [], account: {} }),
    'GET /api/dashboard/trackable_defs': () => ({
      defs: state.definitions.map((d) => ({ ...d, reading_count: state.entries.filter((e) => isReading(e) && e.tag === d.tag).length }))
    }),
    'POST /api/dashboard/trackable_defs': async ({ request }) => {
      const { chart_defaults, ...made } = await wrote(request)
      state.definitions.push({ ...made, chart_defaults_json: JSON.stringify(chart_defaults), chart_review: 'reviewed', chart_revision: 1 })
      return HttpResponse.json({ tag: made.tag }, { status: 201 })
    },
    'GET /api/dashboard/trackables': ({ url }) => {
      const type = url.searchParams.get('type')
      const entries = state.entries.filter((e) => !type || e.type === type).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      return { entries, count: entries.length }
    },
    'GET /api/dashboard/trackable_history': ({ url }) => {
      const tag = url.searchParams.get('tag')
      const found = state.definitions.find((d) => d.tag === tag)
      if (!found) return HttpResponse.json({ error: 'Unknown trackable' }, { status: 400 })
      const points = state.entries.filter((e) => isReading(e) && e.tag === tag && Number.isFinite(Number(e.value)))
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
        .map((e) => ({ id: e.id, timestamp: e.timestamp, recorded_at: e.timestamp, value: Number(e.value), visualization: 'readings', chart: e.chart ?? { ...JSON.parse(found.chart_defaults_json), aggregation: 'none' } }))
      return { definition: found, points, limit: 10000, truncated: false }
    },
    'GET /api/dashboard/daily_report/history': () => ({ reports: state.reports.map(({ filename, timestamp, status = 'saved' }) => ({ filename, timestamp, status })) }),
    'GET /api/dashboard/daily_report/latest': ({ url }) => {
      const name = url.searchParams.get('filename')
      const found = name ? state.reports.find((r) => r.filename === name) : state.reports[0]
      if (!found) return name ? HttpResponse.json({ error: 'Report not found' }, { status: 404 }) : { report: null, metadata: null }
      return { report: found.report, metadata: { timestamp: found.timestamp }, persistence: { status: found.status ?? 'saved' }, filename: found.filename }
    },
    'POST /api/dashboard/daily_report/retry': async ({ request }) => {
      const { filename } = await wrote(request)
      const found = state.reports.find((r) => r.filename === filename)
      found.status = 'saved'
      return { report: found.report, metadata: { timestamp: found.timestamp }, persistence: { status: 'saved' }, filename }
    },
    'GET /api/specialist/versions': () => ({ active_version: state.story.active_version, draft: state.story.draft, generation: 0, versions: [...state.story.versions].reverse().map(({ case_study: _text, ...v }) => v) }),
    'GET /api/specialist/document': ({ url }) => {
      const version = url.searchParams.get('version') ?? state.story.active_version
      return { bundle: [...state.story.versions, state.story.draft].find((v) => v?.version === version), active_version: state.story.active_version }
    },
    'GET /api/nurse/stakes': () => ({
      review: state.review,
      reference_edits: true,
      ...(state.dismissals ? { dismissals: true } : {}),
      entries: state.proposals.filter((p) => p.status !== 'dismissed')
    }),
    'GET /api/nurse/conversation': () => state.answering === undefined
      ? HttpResponse.json({ error: 'Not Found' }, { status: 404 })
      : { features: ['chat_events'], answering: state.answering },
    'GET /api/nurse/history': () => ({ speaker_id: 'spk-alice', revision: state.revision, messages: state.messages }),
    'PUT /api/nurse/history': async ({ request }) => {
      const { messages } = await wrote(request)
      state.messages = messages
      return { speaker_id: 'spk-alice', revision: ++state.revision }
    },
    'GET /api/inference/settings': () => state.models.settings,
    'GET /api/inference/models': () => ({ models: state.models.catalog }),
    'PUT /api/inference/settings': async ({ request }) => {
      const { revision, mode, ...profile } = await wrote(request)
      const { settings } = state.models
      if (revision !== settings.revision) return HttpResponse.json({ error: 'Settings changed in another tab. Reload and try again.' }, { status: 409 })
      state.models.settings = { ...settings, revision: revision + 1, mode, selected_profile: mode, profiles: { ...settings.profiles, [mode]: profile } }
      state.inference = { available: true, reason: '', can_configure: true }
      return state.models.settings
    },
    'GET /api/nurse/documents': () => ({ documents: state.documents ?? [] }),
    'POST /api/nurse/documents': async ({ request }) => {
      const file = (await request.formData()).get('file')
      const document = { id: `d${(state.documents ?? []).length + 1}`, name: file.name, text: await file.text() }
      state.documents = [...(state.documents ?? []), document]
      return { document }
    }
  }
  for (const action of ['approve', 'dismiss', 'restore']) {
    handlers[`POST /api/specialist/${action}`] = async ({ request }) => {
      const { version, expected_active } = await wrote(request)
      const { story } = state
      if (story.active_version !== expected_active) return HttpResponse.json({ error: 'Active version changed; refresh before reviewing' }, { status: 400 })
      if (action === 'approve') story.versions.push({ ...story.draft, approved: true })
      if (action !== 'dismiss') story.active_version = version
      if (action !== 'restore') story.draft = null
      return {}
    }
  }
  for (const agent of ['nurse', 'doctor', 'specialist']) {
    handlers[`GET /api/${agent}/runs`] = () => ({ features: ['run_cancel'], runs: agent === 'nurse' ? state.runs : [] })
    handlers[`POST /api/${agent}/run`] = async ({ request }) => {
      const body = await wrote(request)
      const id = `${agent}-${++run}`
      runs[id] = body
      return { run_id: id, status: 'started' }
    }
    handlers[`GET /api/${agent}/status/:id`] = async ({ params }) => {
      state.asked.push(params.id)
      if (!runs[params.id]) return HttpResponse.json({ error: 'Unknown run_id' }, { status: 404 })
      // The Doctor's result holds its report, the Specialist's what it handed in.
      if (agent !== 'nurse') return typeof state.result === 'function' ? state.result(agent) : state.result
      try {
        for (const made of await state.nurse(runs[params.id])) {
          state.proposals.push({ id: `p${nextId++}`, status: 'pending', record_id: null, created_at: new Date().toISOString(), definition: null, ...made })
        }
        return { status: 'completed', result: { response: 'Ready for review.' } }
      } catch (err) {
        return { status: 'failed', error: err.message }
      }
    }
    handlers[`POST /api/${agent}/cancel/:id`] = async ({ request }) => { await wrote(request); return { status: 'cancelled' } }
  }
  server.use(
    http.put(`${BASE}/api/nurse/stakes/:id/text`, async ({ request, params }) => {
      const { thought, verity, valence, references } = await wrote(request)
      const { payload } = state.proposals.find((p) => p.id === params.id)
      return HttpResponse.json(Object.assign(payload, { thought, verity, valence }, references && { references }))
    }),
    http.post(`${BASE}/api/nurse/stakes/:id/approve`, async ({ request, params }) => {
      await wrote(request)
      const found = state.proposals.find((p) => p.id === params.id)
      if (!found || state.failing.approve) return HttpResponse.json({ error: state.failing.approve ?? 'Proposal not found' }, { status: 400 })
      found.status = 'staked'
      found.record_id = nextId++
      if (found.kind === 'trackable') {
        const entry = reading(found.payload.tag, found.payload.value)
        state.entries.push(entry)
        return HttpResponse.json({ result: { logged: 1, entries: [{ ...entry, id: found.record_id }], description: 'Logged 1 entries' } })
      }
      return HttpResponse.json({ result: { logged: 1, record_ids: [found.record_id] } })
    }),
    http.post(`${BASE}/api/nurse/stakes/:id/dismiss`, async ({ request, params }) => {
      if (!state.dismissals) return HttpResponse.json({ error: 'Not Found' }, { status: 404 })
      await wrote(request)
      const found = state.proposals.find((p) => p.id === params.id)
      if (state.failing.dismiss) return HttpResponse.json({ error: state.failing.dismiss }, { status: 400 })
      found.status = 'dismissed'
      return HttpResponse.json({ status: found.status })
    }),
    ...Object.entries(handlers).map(([key, answer]) => {
      const [method, path] = key.split(' ')
      return http[method.toLowerCase()](BASE + path, async (info) => {
        const failed = state.failing[path]
        if (failed) return HttpResponse.json({ error: failed.error ?? 'boom' }, { status: failed.status ?? 500 })
        const out = await answer({ ...info, url: new URL(info.request.url) })
        return out instanceof Response ? out : HttpResponse.json(out)
      })
    })
  )
  return { state, calls, runsOf: (agent) => calls.filter((c) => c.path === `/api/${agent}/run`).map((c) => c.body) }
}

/** What the Nurse proposes for a reading. */
export const proposed = (tag, value) => ({ kind: 'trackable', payload: { type: 'statement', tag, value: String(value), reasoning: 'As said.', verity: 0.95, valence: 0 }, definition: { tag, unit: null } })

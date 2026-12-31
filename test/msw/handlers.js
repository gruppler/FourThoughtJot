import { http, HttpResponse } from 'msw'

/** Origin of the fake Rhizome node that the default handlers answer for. */
export const NODE = 'http://node.test'

const TIERS = ['private', 'local', 'global']
const TYPES = ['statement', 'reflection', 'prediction', 'question']
const MAX_DISTILL = 50000

/** Python's `str(sorted(values))`, as Rhizome puts it in its error messages. */
const pyList = (values) => `[${[...values].sort().map((v) => `'${v}'`).join(', ')}]`

/** Rhizome's `SINGLE_CLAIM_MESSAGE` (rhizome/fourthought_validation.py). */
export const SINGLE_CLAIM_MESSAGE =
  'Please split this into separate stakes. Each stake should contain one ' +
  'sentence that makes one claim. A connection between things can be one claim.'

const PROTECTED_DOT = '\u2024'
const protect = (match) => match.replaceAll('.', PROTECTED_DOT)

/** The local date `n` days before today as `YYYY-MM-DD`, as Rhizome's cost log dates its days. */
export function daysAgo (n) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Port of Rhizome's `validate_stake_sentence` boundary check: abbreviations,
 * initials before a capitalised word, and dots inside words (decimals, URLs)
 * are not sentence boundaries.
 */
export function isMultiClaim (thought) {
  const text = String(thought).trim()
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e)\./gi, protect)
    .replace(/\b[A-Z]\.(?=\s+[A-Z]\w*\b)/g, protect)
    .replace(/(?<=\w)\.(?=\w)/g, PROTECTED_DOT)
  return /[.!?]+["'’”)\]]*\s+\S/.test(text)
}

function createState () {
  const accounts = [
    {
      password: 'correct horse battery',
      account: { account_id: 'acct-alice', login_name: 'alice', authority: 'member', status: 'active', created_at: '2026-11-02T10:00:00+00:00', last_login_at: '2026-12-16T09:30:00+00:00' },
      speaker: { speaker_id: 'spk-alice', display_name: 'Alice' },
      access: { stake: true, use_paid_models: true, use_local_models: true, use_agents: true }
    },
    {
      // The node's administrator.
      password: 'fictional admin password',
      authority: 'admin',
      account: { account_id: 'acct-ada', login_name: 'ada', status: 'active', created_at: '2026-11-01T09:00:00+00:00', last_login_at: '2026-12-17T08:00:00+00:00' },
      speaker: { speaker_id: 'spk-operator', display_name: 'Ada' },
      access: { stake: true, use_paid_models: true, use_local_models: true, use_agents: true }
    },
    {
      password: 'fictional reader password',
      account: { account_id: 'acct-reader', login_name: 'reader', authority: 'member', status: 'active', created_at: '2026-11-03T11:00:00+00:00', last_login_at: null },
      speaker: { speaker_id: 'spk-reader', display_name: 'Reader' },
      access: { stake: false, use_paid_models: false, use_local_models: false }
    }
  ]
  const entry = (id, fields) => ({
    id,
    thought: `Seed thought ${id}.`,
    type: 'statement',
    domain: 'cognicism',
    tier: 'local',
    verity: 0.5,
    valence: 0,
    reply_to: null,
    references: [],
    speaker_id: 'spk-alice',
    username: 'Alice',
    timestamp: `2026-12-0${id}T12:00:00`,
    ...fields
  })
  return {
    // The app's /extension/extension.json, as `yarn extension` publishes it; null is none.
    extension: null,
    // `/api/fourthought/capabilities`' features; null is a node without that endpoint.
    features: null,
    // The queries `/api/fourthought/search` was asked with; `searchDown` answers 503, as a node whose embedding model is not answering.
    searches: [],
    searchDown: false,
    // The queries `/api/fourthought/export.csv` was asked with.
    exports: [],
    // Stakes Iris proposed in chat (`stake_confirmation`), each with its `owner` speaker id.
    proposals: [],
    /** Set to answer the `edit` action as a node from before it does. */
    proposalEditsUnsupported: false,
    /**
     * Rhizome 0.1.8's review queue, `/api/chat/stakes`, for its one owner: `{ conversation_id, review, entries }`,
     * each entry `{ id, status, payload }`; null is a node without it.
     */
    stakeQueue: null,
    /** What `/api/chat/documents` lists; null is a node without it. */
    documents: null,
    // The `recording_id` of each run that had one.
    // The `threads` each chat run named.
    runThreads: [],
    recordings: [],
    // Each run's `agent_kwargs`, in order.
    runKwargs: [],
    accounts,
    /** `{ login_name, csrf_token }` for the latest login, or null. */
    session: null,
    nextId: 4,
    nextCsrf: 1,
    entries: [
      entry(1, { thought: 'The river is rising.' }),
      entry(2, { thought: 'It rose a metre overnight.', reply_to: 1, type: 'reflection' }),
      entry(3, { thought: 'Will it flood the town?', type: 'question', tier: 'global', speaker_id: 'spk-reader', username: 'Reader' })
    ],
    /** Speaker votes: `{ id, verity, valence, speaker_id }`, latest per speaker counts. */
    votes: [],
    peers: [{ node_id: 'peer-1', name: 'Peer One', url: 'https://peer.test' }],
    /** `/api/rhizome/v1/settings` for administrators; `feed` is null on a node without listener stats. */
    nodeSettings: { name: 'Home', iris_name: 'Iris', broadcasting: true, addresses: ['https://home.test:4445'], feed: null, app_url: '', web_push_contact: { value: 'mailto:ops@home.test', saved: '', default: 'mailto:ops@home.test' } },
    warmChecks: 2,
    /** `/api/protocol` for administrators (null: a node without it): Iris's goal and protocol text, and the protocol's version. */
    protocol: { goal: 'Help the town think clearly', protocol: 'Ask before assuming.', version: 3 },
    /**
     * `/api/cost` for administrators (null: a node without it), as Rhizome's CostTracker.get_costs answers:
     * amounts are dollars as numbers, `daily_totals` is newest first and lists only days with calls, and
     * `budget` is the daily budget in dollars (0 for none).
     */
    cost: {
      total: 12.3456,
      total_calls: 120,
      today: 2.5,
      by_module: [
        { module: 'chat', calls: 80, cost: 9, input_tokens: 1000, output_tokens: 500 },
        { module: 'distill', calls: 40, cost: 3.3456, input_tokens: 800, output_tokens: 200 }
      ],
      by_model: [{ model: 'claude-sonnet', calls: 120, cost: 12.3456, input_tokens: 1800, output_tokens: 700 }],
      recent: [],
      daily_totals: [
        { date: daysAgo(0), cost: 2.5, calls: 30 },
        { date: daysAgo(1), cost: 4, calls: 50 },
        { date: daysAgo(2), cost: 5.8456, calls: 40 }
      ],
      budget: 10,
      fourthought_db: '/data/fourthought.db'
    },
    /** Nodes asking to connect: `{ node_id, name, address, fingerprint }`. */
    pairRequests: [],
    /** Requests this node sent, as `pairRequests().outgoing` lists them. */
    pairOutgoing: [],
    /** Decisions on them, in order: `{ node_id, approved }`. */
    pairDecisions: [],
    /** `/api/fourthought/exchanges` for administrators. */
    exchanges: { admin: true, exchanges: [], source_requests: [], reference_retention: [] },
    /** Held exchange ids a decision is refused on, as Rhizome refuses one outside its view. */
    decided: [],
    /**
     * `/api/inference` for administrators (null: a node without it), as Rhizome's
     * InferenceState and SubscriptionRegistry keep it. `catalogs` lists each
     * mode's models; a subscription's are per connection. A device sign-in
     * finishes after `deviceChecks` more reads of the settings.
     */
    inference: {
      revision: 2,
      mode: 'local',
      selected_profile: 'local',
      profiles: { local: { model: 'qwen3:8b', helper_model: 'qwen3:1.7b' } },
      browser_signin_available: false,
      connections: {},
      catalogs: {
        api: [
          { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', tools: true },
          { id: 'gpt-5', name: 'GPT-5', tools: true }
        ],
        local: [
          { id: 'qwen3:8b', name: 'qwen3:8b', tools: true, search: false, thinking: true },
          { id: 'qwen3:1.7b', name: 'qwen3:1.7b', tools: true, search: false, thinking: true },
          { id: 'gemma3:4b', name: 'gemma3:4b', tools: false, search: false, thinking: false }
        ],
        subscription: [
          { id: 'gpt-5.1', name: 'GPT-5.1', tools: true, search: true },
          { id: 'gpt-5.1-mini', name: 'GPT-5.1 mini', tools: true, search: true }
        ]
      },
      // `apiKeys` null: a node that takes keys only from its environment.
      apiKeys: null,
      keyAnswer: 'accepted',
      deviceChecks: 2,
      nextConnection: 1
    },
    /** Decisions on sources and held exchanges, in order: `{ key, approve }` or `{ id, approve, sources }`. */
    recognitionDecisions: [],
    /** `/api/admin/update/status` for administrators. */
    updateStatus: { version: '1.0.0', latest: '1.0.0', update_available: false, can_apply: false, blockers: [] },
    /** What `/api/admin/update/apply` answers: `{ status, body }`; the requests it took are kept in `updateApplied`. */
    updateApply: { status: 202, body: { status: 'restarting', target: 'v1.1.0' } },
    updateApplied: [],
    /** `/jot/update/status` of the server that serves Jot; null where another one does. */
    jotUpdate: null,
    /** What `/jot/update/apply` answers, and the targets it was asked for. */
    jotUpdateApply: { status: 202, body: { status: 'updating' } },
    jotUpdateApplied: [],
    /** What `DELETE /api/admin/speakers/<id>` says it released; Rhizome's stores release none today. */
    releasedStakes: 0,
    nextAccount: 1,
    /** The address `prepare_share` gives for each scope. */
    shareAddresses: { same_computer: 'https://127.0.0.1:4445', local_network: 'https://192.168.1.2:4445', internet: 'https://home.test:4445' },
    /** This node's advertised browser app, served in its manifest when set. */
    appUrl: null,
    irisName: null,
    /** Peers whose search ignores `reference_id`, as one from before it does. */
    oldPeers: [],
    /** Entries served by `/peers/:node_id/search`, keyed by node_id. */
    peerEntries: {
      'peer-1': [entry(101, { stake_id: 'fourthought:stake:peer.test:101', thought: 'A peer observation.', remote: true, peer_id: 'peer-1', speaker_id: 'spk-peer', username: 'Peer Speaker' })]
    },
    suggestion: {
      type: 'statement',
      type_reason: 'It asserts a claim.',
      domain: 'cognicism',
      verity: 0.7,
      valence: 0.2,
      iris_assessment_receipt: 'receipt-1'
    },
    /** When set, `/distill` returns these drafts instead of splitting the text by sentence. */
    distillation: null,
    /** Each speaker's chat: `{ revision, messages }`, keyed by speaker_id. */
    chats: {},
    /** Chat runs by run_id: `{ speaker_id, prompt, history, status, result?, error? }`. */
    chatRuns: {},
    /** The answer a new run finishes with at once, from its prompt; null leaves runs in progress. */
    chatAnswer: (prompt) => `You said: ${prompt}`,
    /** Prepared threads by token: `{ speaker_id, revision, prompt }`, each used once. */
    preparations: {},
    /** Saved speaker groups by login name: `[{ id, name, speakers }]`. */
    speakerGroups: {},
    /** This node's id, from its manifest. */
    nodeId: 'rhizome:home',
    /** Notifications by speaker_id: `{ incoming: [Record], outgoing: [Record] }`. */
    feedback: {},
    /** Feedback request bodies as POSTed. */
    feedbackRequests: [],
    /** Notification settings by speaker_id; null makes `/api/account/notifications` a 404 (an older node). */
    notificationSettings: {},
    /** Feed positions by speaker_id, `{ seen, place }` as PUT. */
    feedPositions: {},
    /** The node's VAPID public key; null when it offers no Web Push. */
    pushKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    /** Push subscriptions by speaker_id, as POSTed. */
    pushSubscriptions: {},
    /** What `/api/fourthought/accessible-speakers` returns. */
    accessibleSpeakers: {
      nodes: [{ node_id: 'peer-1', name: 'Peer One', available: true, feedback_supported: true }],
      speakers: [
        { source_node_id: 'peer-1', source_id: 'src-carol', username: 'carol', local_username: 'Carol', node_name: 'Peer One' },
        { source_node_id: 'peer-1', username: 'old', node_name: 'Peer One' }
      ]
    }
  }
}

const error = (status, message) => HttpResponse.json({ error: message }, { status })

function notificationSettingsOf (acct) {
  const key = rhizome.state.pushKey
  return {
    replies: true,
    votes: true,
    mentions: true,
    ...rhizome.state.notificationSettings[acct.speaker.speaker_id],
    push: { available: Boolean(key), public_key: key ?? null }
  }
}

function currentAccount () {
  const { session, accounts } = rhizome.state
  return session ? accounts.find((a) => a.account.login_name === session.login_name) || null : null
}

// As Rhizome: eligible with paid or subscription models; never allowed otherwise.
function privateProcessing (acct) {
  const eligible = Boolean(acct.access.use_paid_models || acct.access.use_subscription_models)
  return { eligible, allow_external: eligible && acct.allowExternal === true }
}

// Rhizome's grants (rhizome/speaker_accounts.py): `CAPABILITIES` and what a new speaker gets.
const CAPABILITIES = ['stake', 'use_local_models', 'use_paid_models', 'use_subscription_models', 'use_agents', 'use_web_search']
const DEFAULT_SPEAKER_GRANTS = { stake: true, use_local_models: false, use_paid_models: false, use_subscription_models: false, use_agents: false, use_web_search: false }

/** As Rhizome's `_validate_grants`: unknown names are refused, values made booleans; null when refused. */
function validGrants (grants) {
  const unknown = Object.keys(grants || {}).filter((key) => !CAPABILITIES.includes(key))
  if (unknown.length) return null
  return Object.fromEntries(Object.entries(grants || {}).map(([key, value]) => [key, Boolean(value)]))
}

/** An account as Rhizome's `AccountService._public` lists it: an administrator may do everything. */
function publicAccount (acct) {
  const authority = acct.authority ?? 'speaker'
  const access = authority === 'admin'
    ? Object.fromEntries(CAPABILITIES.map((key) => [key, true]))
    : { ...DEFAULT_SPEAKER_GRANTS, ...acct.access }
  const { account_id, login_name, status = 'active', created_at = null, last_login_at = null } = acct.account
  return {
    account: { account_id, login_name, status, created_at, last_login_at },
    speaker: { ...acct.speaker },
    authority,
    access,
    theme: 'light',
    private_processing: privateProcessing({ ...acct, access })
  }
}

/** The checks of Rhizome's inference blueprint, in its order; `{ response }` or `{ inference }`. */
function inferenceTarget (request) {
  const acct = currentAccount()
  if (!acct) return { response: error(403, 'Sign in to configure inference') }
  if (acct.authority !== 'admin') return { response: error(403, 'Only the node administrator can configure models') }
  if (request && !csrfOk(request)) return { response: error(403, 'Invalid CSRF token') }
  if (!rhizome.state.inference) return { response: error(404, 'not found') }
  return { inference: rhizome.state.inference }
}

/** `GET /api/inference/settings` as InferenceService.status answers it. */
function inferenceStatus () {
  const { revision, mode, profiles, selected_profile: selected, browser_signin_available: browser, connections } = rhizome.state.inference
  const listed = Object.entries(connections).map(([id, r]) => ({
    id,
    connected: r.connected,
    pending: r.pending,
    label: r.label,
    message: r.message,
    ...(r.pending && r.method === 'device' ? { method: 'device', user_code: r.user_code, url: r.url, expires_at: r.expires_at } : {})
  }))
  return {
    revision,
    mode,
    profiles,
    ...(selected ? { selected_profile: selected } : {}),
    providers: [{ id: 'chatgpt', name: 'ChatGPT', connect_label: 'Sign in with ChatGPT', connect_methods: ['browser', 'device'], connections: listed }],
    browser_signin_available: browser,
    access: null,
    ...(rhizome.state.inference.apiKeys ? { api_keys: rhizome.state.inference.apiKeys.map(({ provider, label, saved, environment }) => {
      const key = saved ?? environment
      return { provider, label, source: saved ? 'saved' : environment ? 'environment' : null, ending: key ? key.slice(-4) : null }
    }) } : {})
  }
}

/** Rhizome's `_iso(_now())`: UTC to the second, with its offset. */
const isoNow = () => new Date().toISOString().slice(0, 19) + '+00:00'

/** The admin speaker routes' checks, in Rhizome's order; the account named by `params`, or `{ response }`. */
function adminTarget (request, params) {
  if (currentAccount()?.authority !== 'admin') return { response: error(403, 'administrator access required') }
  if (!csrfOk(request)) return { response: error(403, 'invalid CSRF token') }
  if (!params) return {}
  const id = decodeURIComponent(params.account_id)
  return { acct: rhizome.state.accounts.find((a) => a.account.account_id === id) }
}

function payload (acct) {
  return {
    authenticated: true,
    account: { ...acct.account },
    speaker: { ...acct.speaker },
    access: { ...acct.access },
    authority: acct.authority ?? 'speaker',
    private_processing: privateProcessing(acct),
    csrf_token: rhizome.state.session.csrf_token
  }
}

const csrfOk = (request) => request.headers.get('X-Rhizome-CSRF') === rhizome.state.session.csrf_token

async function body (request) {
  try {
    return (await request.json()) || {}
  } catch {
    return {}
  }
}

const findEntry = (id) => rhizome.state.entries.find((e) => String(e.id) === String(id))

const withOrigin = (row) => ({ ...row, stake_id: row.stake_id || `fourthought:stake:node.test:${row.id}`, is_original: !row.remote })

/** Speaker votes on `parent` as the reply records Rhizome stores them as. */
const voteRows = (parent) => rhizome.state.votes
  .map((v, i) => ({ v, i }))
  .filter(({ v }) => !v.peer_id && String(v.id) === String(parent.id))
  .map(({ v, i }) => ({
    ...parent,
    id: 100000 + i,
    reply_to: parent.id,
    assessment_of: parent.id,
    verity: v.verity,
    valence: v.valence,
    speaker_id: v.speaker_id,
    username: v.username ?? rhizome.state.accounts.find((a) => a.speaker.speaker_id === v.speaker_id)?.speaker.display_name ?? v.speaker_id,
    timestamp: v.timestamp ?? new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    references: []
  }))

const has = (feature) => Boolean(rhizome.state.features?.includes(feature))

const queueState = () => {
  const { conversation_id, review, reference_edits, entries } = rhizome.state.stakeQueue
  return { owner: currentAccount().speaker.speaker_id, conversation_id, review, reference_edits, entries: entries.map((e) => ({ kind: 'thought', record_id: null, created_at: '2026-12-22T11:00:00', ...e })) }
}
/** A write to the review queue: `act(data, account)` answers the body, or the words of a 400. */
async function queueWrite (request, act) {
  if (!rhizome.state.stakeQueue) return error(404, 'Not Found')
  const acct = currentAccount()
  if (!acct?.access.use_agents) return error(403, 'Agent access is required')
  if (!csrfOk(request)) return error(403, 'Invalid CSRF token')
  if (!acct.access.stake) return error(403, 'Staking is not enabled for this account')
  const answer = act(await body(request), acct)
  return typeof answer === 'string' ? error(400, answer) : HttpResponse.json(answer)
}

// Word families standing in for meaning in the fake search.
const MEANINGS = [
  ['river', 'flood', 'rain', 'rising', 'dam', 'water'],
  ['budget', 'price', 'cost', 'fund'],
  ['song', 'choir', 'melody']
]

/** Each speaker's latest vote on `parent`, newest first, as `include_voters` lists them. */
function votersOf (parent) {
  const latest = new Map()
  for (const v of rhizome.state.votes) if (String(v.id) === String(parent.id)) latest.set(v.speaker_id, v)
  return [...latest.values()].reverse().map((v) => ({
    speaker_id: v.speaker_id,
    username: rhizome.state.accounts.find((a) => a.speaker.speaker_id === v.speaker_id)?.speaker.display_name ?? v.speaker_id,
    verity: v.verity,
    valence: v.valence,
    timestamp: v.timestamp ?? null,
    iris: false
  }))
}

function voteSummary (parent) {
  const latest = new Map()
  for (const v of rhizome.state.votes) if (String(v.id) === String(parent.id)) latest.set(v.speaker_id, v)
  const votes = [...latest.values()]
  return {
    original: { verity: parent.verity, valence: parent.valence },
    aggregate: votes.length
      ? {
          verity: votes.reduce((s, v) => s + v.verity, 0) / votes.length,
          valence: votes.reduce((s, v) => s + v.valence, 0) / votes.length,
          count: votes.length
        }
      : null,
    iris: null
  }
}

/** Checks session, CSRF and stake access for stake and vote, in Rhizome's order. */
function guardStakeWrite (request, verb) {
  const acct = currentAccount()
  if (!acct) return { response: error(401, `log in to ${verb}`) }
  if (!csrfOk(request)) return { response: error(403, 'invalid CSRF token') }
  if (!acct.access.stake) return { response: error(403, 'staking is not enabled for this account') }
  return { acct }
}

/** Model routes need an explicit tier, and CSRF only when logged in. */
function guardModelInput (request, data) {
  if (!TIERS.includes(String(data.tier || '').trim().toLowerCase())) {
    return error(403, 'Model input requires an explicit private, local, or global tier')
  }
  if (currentAccount() && !csrfOk(request)) return error(403, 'invalid CSRF token')
  return null
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

const defaults = {
  // Not Rhizome's: the app's own static file, served from the same origin in tests.
  'GET /extension/extension.json': () =>
    rhizome.state.extension ? HttpResponse.json(rhizome.state.extension) : new HttpResponse('Not Found', { status: 404 }),

  'GET /api/chat/history': ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!acct.access.use_agents) return error(403, 'agent use is not enabled for this account')
    const chat = rhizome.state.chats[acct.speaker.speaker_id] ?? { revision: 0, messages: [] }
    const known = { speaker_id: acct.speaker.speaker_id, revision: chat.revision, completed_run_id: chat.completed_run_id ?? null, private: false }
    if (has('chat_events') && new URL(request.url).searchParams.get('since') === String(chat.revision)) return HttpResponse.json({ ...known, unchanged: true })
    return HttpResponse.json({ ...known, messages: chat.messages })
  },

  'PUT /api/chat/history': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    if (!acct.access.use_agents) return error(403, 'agent use is not enabled for this account')
    const data = await body(request)
    const id = acct.speaker.speaker_id
    if (data.speaker_id !== id) return error(403, 'conversation belongs to another speaker')
    const chat = rhizome.state.chats[id] ?? { revision: 0, messages: [] }
    if (data.revision !== chat.revision) return error(409, 'Conversation changed in another tab; reload it before saving.')
    // A node with `thinking` also keeps an answer's thinking.
    const extra = (m) => Object.keys(m).filter((key) => key !== 'role' && key !== 'content')
    // One with `answer_versions`, the earlier answers to its question.
    // One with `proposal_set_aside`, the run that wrote each answer.
    const runOk = (v) => has('proposal_set_aside') && typeof v.run_id === 'string' && v.run_id !== ''
    const version = (v) => typeof v?.content === 'string' && Object.keys(v).every((key) => key === 'content' || (key === 'thinking' && typeof v.thinking === 'string') || (key === 'run_id' && runOk(v)))
    const keeps = (m) => !extra(m).length || (m.role === 'assistant' && extra(m).every((key) =>
      (key === 'thinking' && has('thinking') && typeof m.thinking === 'string') ||
      (key === 'run_id' && runOk(m)) ||
      (key === 'versions' && has('answer_versions') && Array.isArray(m.versions) && m.versions.length > 0 && m.versions.length <= 20 && m.versions.every(version))))
    if (!Array.isArray(data.messages) || data.messages.some((m) => !['user', 'assistant'].includes(m?.role) || typeof m.content !== 'string' || !keeps(m))) {
      return error(400, 'messages must be a list of {role, content}')
    }
    rhizome.state.chats[id] = { revision: chat.revision + 1, messages: data.messages, completed_run_id: data.completed_run_id }
    return HttpResponse.json({ speaker_id: id, revision: chat.revision + 1 })
  },

  // Like Rhizome: prepares a thread for the conversation at `revision`.
  'POST /api/chat/thread-context': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    if (!acct.access.use_agents) return error(403, 'agent access is not enabled for this account')
    const url = new URL(request.url)
    const id = url.searchParams.get('id')
    const peer = url.searchParams.get('peer_id')
    if (!peer && !findEntry(id)) return error(404, `thought ${id} not found`)
    const data = await body(request)
    const chat = rhizome.state.chats[acct.speaker.speaker_id] ?? { revision: 0, messages: [] }
    if (data.revision !== chat.revision) return error(409, 'Conversation changed in another tab. Reload before loading a thread.')
    const params = new URLSearchParams({ thought: id, ...(peer ? { node: peer } : {}) })
    const prompt = `Integrate [this thread](/fourthought?${params}).`
    const token = `${Object.keys(rhizome.state.preparations).length + 1}`.padStart(32, 'a')
    rhizome.state.preparations[token] = { speaker_id: acct.speaker.speaker_id, revision: chat.revision, prompt }
    return HttpResponse.json({ prompt, private: false, preparation_token: token })
  },

  'POST /api/chat/run': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    if (!acct.access.use_agents) return error(403, 'agent use is not enabled for this account')
    const data = await body(request)
    if (!data.prompt) return error(400, 'prompt is required')
    rhizome.state.runKwargs.push(data.agent_kwargs ?? {})
    if (data.recording_id) rhizome.state.recordings.push(data.recording_id)
    if (data.threads) rhizome.state.runThreads.push(data.threads)
    if (data.preparation_token) {
      const prep = rhizome.state.preparations[data.preparation_token]
      const chat = rhizome.state.chats[acct.speaker.speaker_id] ?? { revision: 0, messages: [] }
      const last = chat.messages.at(-1)
      delete rhizome.state.preparations[data.preparation_token]
      if (!prep || prep.speaker_id !== acct.speaker.speaker_id || chat.revision !== prep.revision + 1 ||
          last?.role !== 'user' || last.content !== prep.prompt) {
        return error(409, 'Prepared thread no longer matches this conversation. Reload and try again.')
      }
    }
    const run_id = `run${Object.keys(rhizome.state.chatRuns).length + 1}`.padEnd(16, '0')
    const answer = rhizome.state.chatAnswer
    rhizome.state.chatRuns[run_id] = {
      speaker_id: acct.speaker.speaker_id,
      prompt: data.prompt,
      history: data.agent_kwargs?.history ?? [],
      ...(answer ? { status: 'completed', result: { response: answer(data.prompt) } } : { status: 'in_progress' })
    }
    return HttpResponse.json({ run_id, status: 'started' })
  },

  'PUT /api/account/private-processing': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const data = await body(request)
    if (Object.keys(data).join() !== 'allow_external') return error(400, 'Supply only allow_external for the signed-in account')
    if (typeof data.allow_external !== 'boolean') return error(400, 'allow_external must be a boolean')
    if (!privateProcessing(acct).eligible) return error(403, 'Third-party model access is not enabled for this account')
    acct.allowExternal = data.allow_external
    return HttpResponse.json({ private_processing: privateProcessing(acct) })
  },

  'POST /api/account/change-password': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { current_password: current, new_password: next } = await body(request)
    if (current !== acct.password) return error(400, 'current password is incorrect')
    if (typeof next !== 'string' || next.length < 10) return error(400, 'password must be at least 10 characters')
    acct.password = next
    return HttpResponse.json({ ok: true })
  },

  'GET /.well-known/rhizome': () => HttpResponse.json({ node_id: rhizome.state.nodeId, name: 'Home', ...(rhizome.state.appUrl ? { app_url: rhizome.state.appUrl } : {}), ...(rhizome.state.irisName ? { iris_name: rhizome.state.irisName } : {}) }),

  'GET /api/feedback': () => {
    const acct = currentAccount()
    if (!acct) return error(403, 'log in to manage peer stakes')
    const box = rhizome.state.feedback[acct.speaker.speaker_id] ?? { incoming: [], outgoing: [] }
    return HttpResponse.json({
      unread: box.incoming.filter((item) => item.status === 'unread').length,
      incoming: box.incoming,
      outgoing: box.outgoing.filter((item) => !item.cleared)
    })
  },

  'GET /api/feedback/:id': ({ params }) => {
    const acct = currentAccount()
    const item = acct && rhizome.state.feedback[acct.speaker.speaker_id]?.incoming.find((i) => i.id === params.id)
    if (!item) return error(403, 'this notification is not available to this speaker')
    return HttpResponse.json(item)
  },

  'POST /api/feedback/:id': async ({ request, params }) => {
    const acct = currentAccount()
    if (!acct) return error(403, 'log in to manage peer stakes')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { status } = await body(request)
    if (!['read', 'dismissed', 'cleared'].includes(status)) return error(400, 'invalid notification status')
    const box = rhizome.state.feedback[acct.speaker.speaker_id] ?? { incoming: [], outgoing: [] }
    if (status === 'cleared') {
      const item = box.outgoing.find((i) => i.id === params.id)
      if (!item) return error(403, 'this sent request belongs to another speaker')
      item.cleared = true
      return HttpResponse.json(item)
    }
    const item = box.incoming.find((i) => i.id === params.id)
    if (!item) return error(403, 'this notification is not available to this speaker')
    if (item.status !== 'completed' && !(item.status === 'dismissed' && status === 'read')) item.status = status
    return HttpResponse.json(item)
  },

  'GET /api/account/notifications': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (rhizome.state.notificationSettings === null) return error(404, 'not found')
    return HttpResponse.json(notificationSettingsOf(acct))
  },

  'GET /api/account/feed-position': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    return HttpResponse.json({ seen: null, place: null, ...rhizome.state.feedPositions[acct.speaker.speaker_id] })
  },

  'PUT /api/account/feed-position': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const id = acct.speaker.speaker_id
    rhizome.state.feedPositions[id] = { seen: null, place: null, ...rhizome.state.feedPositions[id], ...await body(request) }
    return HttpResponse.json(rhizome.state.feedPositions[id])
  },

  'PUT /api/account/notifications': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (rhizome.state.notificationSettings === null) return error(404, 'not found')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const data = await body(request)
    const keys = Object.keys(data ?? {})
    if (!keys.length || keys.some((k) => !['replies', 'votes', 'mentions'].includes(k) || typeof data[k] !== 'boolean')) {
      return error(400, 'expected replies, votes or mentions as booleans')
    }
    const id = acct.speaker.speaker_id
    rhizome.state.notificationSettings[id] = { ...rhizome.state.notificationSettings[id], ...data }
    return HttpResponse.json(notificationSettingsOf(acct))
  },

  'POST /api/account/push-subscriptions': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { subscription } = await body(request)
    if (!String(subscription?.endpoint ?? '').startsWith('https://') || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return error(400, 'invalid subscription')
    }
    const list = rhizome.state.pushSubscriptions[acct.speaker.speaker_id] ??= []
    if (!list.some((s) => s.endpoint === subscription.endpoint)) list.push(subscription)
    return HttpResponse.json({ ok: true }, { status: 201 })
  },

  'DELETE /api/account/push-subscriptions': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { endpoint } = await body(request)
    const id = acct.speaker.speaker_id
    rhizome.state.pushSubscriptions[id] = (rhizome.state.pushSubscriptions[id] ?? []).filter((s) => s.endpoint !== endpoint)
    return HttpResponse.json({ ok: true })
  },

  'GET /api/fourthought/accessible-speakers': () => {
    if (!currentAccount()) return error(403, 'log in to manage peer stakes')
    return HttpResponse.json(rhizome.state.accessibleSpeakers)
  },

  'POST /api/feedback': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(403, 'log in to manage peer stakes')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    if (!acct.access.stake) return error(403, 'staking access is required to request feedback')
    const data = await body(request)
    if (!Array.isArray(data.recipients) || data.recipients.length < 1 || data.recipients.length > 40) return error(400, 'select 1 to 40 speakers')
    if (data.recipients.some((r) => Object.keys(r).sort().join() !== 'node_id,source_id')) return error(400, 'invalid recipient')
    if (!['vote', 'reply', 'either'].includes(data.action)) return error(400, 'choose vote, reply, or either')
    rhizome.state.feedbackRequests.push(data)
    const box = (rhizome.state.feedback[acct.speaker.speaker_id] ??= { incoming: [], outgoing: [] })
    const nodes = [...new Set(data.recipients.map((r) => r.node_id))]
    const requests = nodes.map((node, i) => ({
      id: `${data.request_id}-${i}`, direction: 'out', status: 'pending', target: data.target, action: data.action, note: data.note,
      sender: { node_id: rhizome.state.nodeId, source_id: acct.speaker.speaker_id, name: acct.speaker.display_name },
      created_at: Date.now() / 1000, event: 'request', recipients: data.recipients.filter((r) => r.node_id === node).map((r) => r.source_id), thought_preview: ''
    }))
    box.outgoing.push(...requests)
    return HttpResponse.json({ requests }, { status: 202 })
  },

  'GET /api/chat/status/:id': ({ params }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    const run = rhizome.state.chatRuns[params.id]
    if (!run || run.speaker_id !== acct.speaker.speaker_id) return error(404, 'Unknown run_id')
    return HttpResponse.json({ run_id: params.id, status: run.status, ...(run.result ? { result: run.result } : {}), ...(run.error ? { error: run.error } : {}) })
  },

  // No other Rhizome app is served beside the node.
  'GET /apps/self-health/api/account': () => HttpResponse.json({ error: 'Not Found' }, { status: 404 }),
  'GET /api/account': () => {
    const acct = currentAccount()
    return HttpResponse.json(acct ? payload(acct) : { authenticated: false })
  },

  'POST /api/account/login': async ({ request }) => {
    const { login_name: name = '', password = '' } = await body(request)
    const acct = rhizome.state.accounts.find(
      (a) => a.account.login_name.toLowerCase() === String(name).trim().toLowerCase() && a.password === password
    )
    if (!acct || (acct.account.status ?? 'active') !== 'active') return error(401, 'invalid login name or password')
    rhizome.state.session = { login_name: acct.account.login_name, csrf_token: `csrf-${rhizome.state.nextCsrf++}` }
    return HttpResponse.json(payload(acct))
  },

  'POST /api/account/logout': ({ request }) => {
    if (currentAccount() && !csrfOk(request)) return error(403, 'invalid CSRF token')
    rhizome.state.session = null
    return HttpResponse.json({ authenticated: false })
  },

  'GET /api/account/speaker-groups': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    return HttpResponse.json({ groups: rhizome.state.speakerGroups[acct.account.login_name] ?? [] })
  },

  'POST /api/account/speaker-groups': async ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { group } = await body(request)
    if (!group || typeof group.id !== 'string' || !group.id.startsWith('group:') || group.id.length > 150) return error(400, 'invalid group ID')
    const list = (rhizome.state.speakerGroups[acct.account.login_name] ??= [])
    const at = list.findIndex((g) => g.id === group.id)
    if (group.deleted === true) {
      if (at >= 0) list.splice(at, 1)
    } else {
      const name = typeof group.name === 'string' ? group.name.trim() : ''
      const speakers = group.speakers
      if (!name || name.length > 80 || !Array.isArray(speakers) || speakers.length < 1 || speakers.length > 500 ||
        speakers.some((x) => typeof x !== 'string' || !x || x.length > 300)) return error(400, 'Enter a group name and select speakers.')
      const value = { id: group.id, name, speakers: [...new Set(speakers)] }
      if (at >= 0) list[at] = value
      else list.push(value)
    }
    return HttpResponse.json({ groups: list })
  },

  'GET /api/account/speaker-groups/choices': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    const local = rhizome.state.accounts.map((a) => ({
      source_node_id: rhizome.state.nodeId, source_id: a.speaker.speaker_id, username: a.account.login_name, node_name: 'Home'
    }))
    return HttpResponse.json({ nodes: rhizome.state.accessibleSpeakers.nodes, speakers: [...local, ...rhizome.state.accessibleSpeakers.speakers] })
  },

  'GET /api/fourthought/range': ({ request }) => {
    const roots = new URL(request.url).searchParams.get('roots') === '1'
    const times = rhizome.state.entries.filter((e) => !roots || e.reply_to === null).map((e) => e.timestamp).sort()
    const today = new Date().toISOString().slice(0, 10)
    return HttpResponse.json({ min: times[0] ?? today, max: times.at(-1) ?? today, count: times.length })
  },

  'GET /api/fourthought/list': ({ request }) => {
    const p = new URL(request.url).searchParams
    const tier = (p.get('tier') || '').toLowerCase()
    if (tier && !TIERS.includes(tier)) return error(400, `tier must be one of ${pyList(TIERS)}`)
    const limit = clamp(parseInt(p.get('limit') || '100', 10) || 100, 1, 500)
    const q = (p.get('q') || '').toLowerCase()
    const after = p.get('after') ? Date.parse(p.get('after')) : null
    const roots = ['1', 'true', 'yes'].includes((p.get('roots') || '').toLowerCase())
    let speakers = null
    if (p.has('speakers')) {
      let selectors
      try { selectors = JSON.parse(p.get('speakers')) } catch { selectors = null }
      if (!Array.isArray(selectors) || selectors.length < 1 || selectors.length > 100) return error(400, 'speakers must list 1 to 100 selectors')
      speakers = new Set(selectors.map((x) => x.speaker_id))
    }
    // Like Rhizome, only `/thread` leaves votes out: a reply_to listing has them.
    const parent = p.get('reply_to') ? findEntry(p.get('reply_to')) : null
    const matches = [...rhizome.state.entries, ...(parent ? voteRows(parent) : [])]
      .filter((e) =>
        (!tier || e.tier === tier) &&
        (!p.get('type') || e.type === p.get('type')) &&
        (!p.get('domain') || e.domain === p.get('domain')) &&
        (!p.get('speaker_id') || e.speaker_id === p.get('speaker_id')) &&
        (!p.get('reply_to') || String(e.reply_to) === p.get('reply_to')) &&
        (!roots || e.reply_to === null) &&
        // Like Rhizome, `after` compares instants, strictly.
        (after === null || Date.parse(e.timestamp) > after) &&
        // Like Rhizome's timeline: whole days, both ends included.
        (!p.get('date_start') || e.timestamp >= p.get('date_start')) &&
        (!p.get('date_end') || e.timestamp <= `${p.get('date_end')}T23:59:59`) &&
        (!speakers || speakers.has(e.speaker_id)) &&
        (!p.get('reference_id') || (e.references ?? []).map(String).includes(p.get('reference_id'))) &&
        (!q || e.thought.toLowerCase().includes(q)))
      .sort((a, b) => b.id - a.id)
    const cursor = p.get('cursor')
    let entries = matches.filter((e) => !cursor || e.id < Number(cursor)).slice(0, limit)
    if (p.get('include_reply_counts') === '1') {
      entries = entries.map((e) => ({ ...e, reply_count: rhizome.state.entries.filter((r) => r.reply_to === e.id).length }))
    }
    if (p.get('include_votes') === '1') entries = entries.map((e) => ({ ...e, votes: voteSummary(e) }))
    if (p.get('include_origin') === '1') entries = entries.map(withOrigin)
    // Like Rhizome, any non-empty page carries a cursor; the page after the last is empty.
    const next_cursor = entries.length ? String(entries[entries.length - 1].id) : null
    return HttpResponse.json({ entries, count: entries.length, total: matches.length, next_cursor })
  },

  'GET /api/fourthought/thread': ({ request }) => {
    const p = new URL(request.url).searchParams
    const id = p.get('id')
    if (!id) return error(400, 'id required')
    const focus = findEntry(id)
    if (!focus) return error(404, `thought ${id} not found`)
    let root = focus
    while (root.reply_to !== null && findEntry(root.reply_to)) root = findEntry(root.reply_to)
    const ids = new Set([root.id])
    let grew = true
    while (grew) {
      grew = false
      for (const e of rhizome.state.entries) {
        if (!ids.has(e.id) && ids.has(e.reply_to)) { ids.add(e.id); grew = true }
      }
    }
    // Like Rhizome, votes are left out: they count on the thought, and are no thoughts of the thread.
    const isVote = (e) => {
      const parent = e.reply_to === null ? null : findEntry(e.reply_to)
      if (!parent) return false
      return e.assessment_of != null ? String(e.assessment_of) === String(parent.id) : e.thought === parent.thought && e.type === parent.type
    }
    let nodes = rhizome.state.entries.filter((e) => ids.has(e.id) && !isVote(e))
    if (p.get('include_origin') === '1') nodes = nodes.map(withOrigin)
    if (p.get('include_votes') === '1' && has('thread_votes')) nodes = nodes.map((n) => ({ ...n, votes: voteSummary(n) }))
    return HttpResponse.json({ root: nodes.find((n) => n.id === root.id), focus_id: focus.id, nodes })
  },

  // Like Rhizome's search by meaning (feature `semantic_search`): every visible
  // thought but votes, nearest first, narrowed by the listing's filters.
  // Meaning here is a few word families.
  'GET /api/fourthought/search': ({ request }) => {
    if (!has('semantic_search')) return error(404, 'Not Found')
    const p = new URL(request.url).searchParams
    const q = (p.get('q') || '').trim()
    if (!q) return error(400, 'q required')
    rhizome.state.searches.push(Object.fromEntries(p))
    if (rhizome.state.searchDown) return error(503, 'semantic search unavailable: Ollama is not answering')
    const limit = clamp(parseInt(p.get('limit') || '20', 10) || 20, 1, 100)
    const vector = (text) => MEANINGS.map((family) => family.filter((word) => text.toLowerCase().includes(word)).length)
    const target = vector(q)
    const roots = ['1', 'true', 'yes'].includes((p.get('roots') || '').toLowerCase())
    let entries = rhizome.state.entries
      .filter((e) => e.assessment_of == null &&
        (!p.get('type') || e.type === p.get('type')) &&
        (!p.get('tier') || e.tier === p.get('tier')) &&
        (!p.get('speaker_id') || e.speaker_id === p.get('speaker_id')) &&
        (!roots || e.reply_to === null))
      .map((e) => ({ ...e, score: vector(e.thought).reduce((sum, value, i) => sum + value * target[i], 0) }))
      .sort((a, b) => b.score - a.score || b.id - a.id)
      .slice(0, limit)
    // A node with `feed_search` adds the listing's extras, as `/list` does.
    if (has('feed_search')) {
      if (p.get('include_reply_counts') === '1') {
        entries = entries.map((e) => ({ ...e, reply_count: rhizome.state.entries.filter((r) => r.reply_to === e.id).length }))
      }
      if (p.get('include_votes') === '1') entries = entries.map((e) => ({ ...e, votes: voteSummary(e) }))
      if (p.get('include_origin') === '1') entries = entries.map(withOrigin)
    }
    return HttpResponse.json({ entries, count: entries.length })
  },

  'GET /api/fourthought/capabilities': () =>
    rhizome.state.features ? HttpResponse.json({ features: rhizome.state.features }) : error(404, 'Not Found'),

  'GET /api/fourthought/references': ({ request }) => {
    if (!has('references_batch')) return error(404, 'Not Found')
    const ids = (new URL(request.url).searchParams.get('ids') || '').split(',').filter(Boolean)
    if (!ids.length || ids.length > 50) return error(400, 'ids must name 1 to 50 thoughts')
    const entries = {}
    const unavailable = {}
    for (const id of ids) {
      const entry = findEntry(id)
      if (entry) entries[id] = entry
      else unavailable[id] = 'referenced thought unavailable'
    }
    return HttpResponse.json({ entries, unavailable })
  },

  'GET /api/fourthought/export.csv': ({ request }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    const query = Object.fromEntries(new URL(request.url).searchParams)
    rhizome.state.exports.push(query)
    const rows = rhizome.state.entries.filter((e) => query.scope === 'all' || e.speaker_id === acct.speaker.speaker_id)
    const text = ['id,thought', ...rows.map((e) => `${e.id},"${e.thought.replace(/"/g, '""')}"`)].join('\r\n') + '\r\n'
    return new HttpResponse(text, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } })
  },

  'GET /api/chat/runs': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    const runs = Object.entries(rhizome.state.chatRuns)
      .filter(([, run]) => run.speaker_id === acct.speaker.speaker_id)
      .map(([run_id, run]) => ({ run_id, status: run.status }))
    const features = ['run_cancel', 'stake_confirmation', 'response_stream', 'thinking', 'conversations', 'answer_versions', 'proposal_links', 'proposal_set_aside', 'proposal_reference_edits', 'thread_references', 'chat_events'].filter(has)
    return HttpResponse.json({ runs, ...(features.length ? { features } : {}) })
  },

  'GET /api/chat/proposals': () => {
    if (!has('stake_confirmation')) return error(404, 'Not Found')
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    const proposals = rhizome.state.proposals
      .filter((p) => p.owner === acct.speaker.speaker_id && p.status === 'pending')
      .map(({ owner, ...p }) => p)
    return HttpResponse.json({ proposals })
  },

  'GET /api/chat/documents': () => {
    if (!rhizome.state.documents) return error(404, 'Not Found')
    if (!currentAccount()?.access.use_agents) return error(403, 'Agent access is required')
    return HttpResponse.json({ documents: rhizome.state.documents })
  },

  'POST /api/chat/documents': async ({ request }) => {
    if (!csrfOk(request)) return error(403, 'Invalid CSRF token')
    const file = (await request.formData()).get('file')
    // An empty file reads as none in the test's DOM.
    const text = file && await file.text()
    if (!text) return error(400, 'Choose a nonempty document no larger than 20 MB')
    const { documents } = rhizome.state
    const document = documents.find((d) => d.text === text) ??
      { id: `doc${rhizome.state.nextId++}`, name: file.name, text, bytes: file.size, parts: 1, characters: text.length, created_at: '2026-12-22T12:00:00', warnings: text.includes('scan') ? ['Some pages have no text'] : [] }
    if (!documents.includes(document)) documents.push(document)
    return HttpResponse.json({ document }, { status: 201 })
  },

  'DELETE /api/chat/documents': ({ request }) => {
    if (!csrfOk(request)) return error(403, 'Invalid CSRF token')
    rhizome.state.documents = []
    return HttpResponse.json({ ok: true })
  },

  'DELETE /api/chat/documents/:id': ({ request, params }) => {
    if (!csrfOk(request)) return error(403, 'Invalid CSRF token')
    const { documents } = rhizome.state
    if (!documents.some((d) => d.id === params.id)) return error(400, 'Document not found')
    rhizome.state.documents = documents.filter((d) => d.id !== params.id)
    return HttpResponse.json({ ok: true })
  },

  'GET /api/chat/stakes': () => {
    if (!rhizome.state.stakeQueue) return error(404, 'Not Found')
    if (!currentAccount()?.access.use_agents) return error(403, 'Agent access is required')
    return HttpResponse.json(queueState())
  },

  'POST /api/chat/stakes/clear': ({ request }) => queueWrite(request, () => {
    const queue = rhizome.state.stakeQueue
    Object.assign(queue, { conversation_id: `${queue.conversation_id}+`, entries: [] })
    return queueState()
  }),

  'PUT /api/chat/stakes/review': ({ request }) => queueWrite(request, ({ review }) => {
    if (typeof review !== 'boolean') return 'review must be a boolean'
    rhizome.state.stakeQueue.review = review
    return { review }
  }),

  'PUT /api/chat/stakes/:id/text': ({ request, params }) => queueWrite(request, (data) => {
    const { conversation_id, entries } = rhizome.state.stakeQueue
    const found = entries.find((e) => e.id === params.id && e.status === 'pending')
    if (!found || data.conversation_id !== conversation_id) return 'Pending thought not found in this conversation.'
    const { payload } = found
    if (payload.thought !== data.original) return 'Draft changed elsewhere. Copy your edits before refreshing.'
    if (('verity' in data || 'valence' in data) && JSON.stringify(data.original_scores) !== JSON.stringify([payload.verity, payload.valence])) {
      return 'Scores changed elsewhere. Refresh before editing again.'
    }
    const { thought, verity = payload.verity, valence = payload.valence } = data
    // An older queue takes no notice of `references`.
    const references = (rhizome.state.stakeQueue.reference_edits && data.references) || payload.references
    if (references?.some((ref) => !payload.references.includes(ref))) return 'References may only be removed from a proposal, not added.'
    return Object.assign(payload, { thought: thought.trim(), verity, valence, references })
  }),

  'POST /api/chat/stakes/:id/approve': ({ request, params }) => queueWrite(request, (data, acct) => {
    const { conversation_id, entries } = rhizome.state.stakeQueue
    const found = entries.find((e) => e.id === params.id)
    if (!found || data.conversation_id !== conversation_id) return 'Proposal not found in this conversation'
    if (found.status === 'staked') return { result: { logged: 1, record_ids: [found.record_id] } }
    if (found.status !== 'pending') return 'Previous approval needs verification before another write can be attempted'
    const { author, parent_proposal: parent, ...payload } = found.payload
    if (data.expected_scores && JSON.stringify(data.expected_scores) !== JSON.stringify([payload.verity, payload.valence])) return 'Scores changed. Review the updated draft before staking.'
    if (data.expected_thought !== undefined && data.expected_thought !== payload.thought) return 'Draft changed. Review the updated text before staking.'
    const staked = parent && entries.find((e) => e.id === parent)
    if (parent && staked?.status !== 'staked') return 'Approve the parent proposal first'
    const entry = {
      ...payload,
      id: rhizome.state.nextId++,
      reply_to: staked ? staked.record_id : payload.reply_to ?? null,
      references: payload.references ?? [],
      timestamp: '2026-12-22T12:00:00',
      speaker_id: author === 'speaker' ? acct.speaker.speaker_id : 'spk-iris',
      username: author === 'speaker' ? acct.speaker.display_name : 'Iris'
    }
    rhizome.state.entries.push(entry)
    Object.assign(found, { status: 'staked', record_id: entry.id })
    return { result: { logged: 1, record_ids: [entry.id] } }
  }),

  // Like Rhizome: the answer shown is the one whose proposals wait; the others' are set aside.
  'POST /api/chat/proposal-runs': async ({ request }) => {
    if (!has('proposal_set_aside')) return error(404, 'Not Found')
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { show = null, aside } = await body(request)
    if (!Array.isArray(aside)) return error(400, 'aside must be a list of run ids')
    const owner = acct.speaker.speaker_id
    const mine = rhizome.state.proposals.filter((p) => p.owner === owner)
    const going = mine.filter((p) => p.status === 'pending' && aside.includes(p.run_id) && p.run_id !== show)
    for (const p of going) p.status = 'set_aside'
    for (const gone of going) {
      const link = `proposal:${gone.id}`
      for (const p of mine.filter((m) => m.status === 'pending')) {
        if (p.reply_to === link) p.reply_to = null
        if (p.references?.includes(link)) p.references = p.references.filter((r) => r !== link)
      }
    }
    if (show) for (const p of mine) if (p.status === 'set_aside' && p.run_id === show) p.status = 'pending'
    return HttpResponse.json({ proposals: mine.filter((p) => p.status === 'pending').map(({ owner: _o, ...p }) => p) })
  },

  'POST /api/chat/proposals/:id': async ({ request, params }) => {
    if (!has('stake_confirmation')) return error(404, 'Not Found')
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const proposal = rhizome.state.proposals.find((p) => p.id === params.id && p.owner === acct.speaker.speaker_id)
    if (!proposal) return error(404, 'proposal not found')
    if (proposal.status !== 'pending') return error(409, `proposal already ${proposal.status}`)
    const { action, edits: sent = {} } = await body(request)
    // Like Rhizome (`proposal_reference_edits`): references may only be taken away.
    if (sent.references && !has('proposal_reference_edits')) return error(400, 'edits may only change its fields')
    if (sent.references?.some((ref) => !proposal.references.includes(ref))) return error(400, 'references may only be removed from a proposal, not added')
    if (action === 'edit') {
      if (rhizome.state.proposalEditsUnsupported) return error(400, 'action must be stake or discard')
      proposal.speaker_edits = { ...sent }
      return HttpResponse.json({ proposal })
    }
    // Like Rhizome: edits the node keeps for it, under those sent now.
    const edits = { ...(proposal.speaker_edits ?? {}), ...sent }
    // Like Rhizome (`proposal_links`): links to a proposal are rewritten when it is staked, dropped when it goes.
    const link = `proposal:${proposal.id}`
    const relink = (to) => {
      for (const other of rhizome.state.proposals) {
        if (other.owner !== proposal.owner || other.status !== 'pending') continue
        if (other.reply_to === link) other.reply_to = to
        if (other.references?.includes(link)) other.references = to === null ? other.references.filter((r) => r !== link) : other.references.map((r) => (r === link ? to : r))
      }
    }
    if (action === 'discard') {
      proposal.status = 'discarded'
      relink(null)
      return HttpResponse.json({ proposal })
    }
    const parent = String(proposal.reply_to ?? '').startsWith('proposal:')
      ? rhizome.state.proposals.find((p) => `proposal:${p.id}` === proposal.reply_to && p.status === 'pending')
      : null
    if (parent) return HttpResponse.json({ error: 'Stake the proposal it replies to first', proposal }, { status: 409 })
    const fields = { ...proposal, ...edits }
    // Like Rhizome: made after private reads, it stays private unless the Speaker chose its tier.
    if (proposal.private_context && edits.tier === undefined) fields.tier = 'private'
    if (!String(fields.thought ?? '').trim()) return error(400, 'thought is required')
    const entry = {
      id: rhizome.state.nextId++,
      timestamp: new Date().toISOString(),
      reply_to: proposal.reply_to ?? null,
      references: (fields.references ?? []).filter((r) => !String(r).startsWith('proposal:')),
      thought: fields.thought,
      type: fields.type,
      domain: fields.domain,
      tier: fields.tier,
      verity: fields.verity,
      valence: fields.valence,
      speaker_id: proposal.author === 'speaker' ? acct.speaker.speaker_id : 'spk-iris',
      username: proposal.author === 'speaker' ? acct.speaker.display_name : 'Iris'
    }
    rhizome.state.entries.push(entry)
    const original = Object.fromEntries(Object.keys(edits).filter((key) => edits[key] !== proposal[key]).map((key) => [key, proposal[key]]))
    Object.assign(proposal, fields, { status: 'staked', staked_id: entry.id, edited: Object.keys(original).length > 0, original: Object.keys(original).length ? original : null })
    relink(entry.id)
    return HttpResponse.json({ proposal, entry })
  },

  'POST /api/chat/cancel/:id': ({ request, params }) => {
    if (!has('run_cancel')) return error(404, 'Not Found')
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const run = rhizome.state.chatRuns[params.id]
    if (!run || run.speaker_id !== acct.speaker.speaker_id) return error(404, 'Unknown run_id')
    if (run.status !== 'in_progress') return HttpResponse.json({ run_id: params.id, status: run.status }, { status: 409 })
    run.status = 'cancelled'
    return HttpResponse.json({ run_id: params.id, status: 'cancelled' })
  },

  'GET /api/fourthought/reference': ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return error(400, 'id required')
    const entry = findEntry(id)
    return entry ? HttpResponse.json({ entry }) : error(404, 'referenced thought unavailable')
  },

  'GET /api/fourthought/votes': ({ request }) => {
    const p = new URL(request.url).searchParams
    const parent = findEntry(p.get('id'))
    if (!parent) return error(404, 'thought not found')
    const summary = voteSummary(parent)
    return HttpResponse.json(p.get('include_voters') === '1' && has('vote_voters') ? { ...summary, voters: votersOf(parent) } : summary)
  },

  'GET /api/fourthought/speakers': () => {
    const seen = new Map()
    for (const e of rhizome.state.entries) {
      if (!seen.has(e.speaker_id)) seen.set(e.speaker_id, { speaker_id: e.speaker_id, display_name: e.username })
    }
    return HttpResponse.json({ speakers: [...seen.values()] })
  },

  'GET /api/rhizome/v1/peers': () => HttpResponse.json({ peers: rhizome.state.peers }),

  'GET /api/rhizome/v1/settings': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (acct.authority !== 'admin') return error(403, 'administrator access required')
    const warmth = rhizome.state.nodeSettings.model_warmth
    // A load under way ends after `warmChecks` more looks.
    if (warmth?.loading && --rhizome.state.warmChecks <= 0) {
      rhizome.state.nodeSettings.model_warmth = { ...warmth, loading: false, loaded: true, expires_at: '2318-01-01T00:00:00Z' }
    }
    return HttpResponse.json(rhizome.state.nodeSettings)
  },

  'GET /api/cost': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (acct.authority !== 'admin') return error(403, 'administrator access required')
    if (!rhizome.state.cost) return error(404, 'not found')
    return HttpResponse.json(rhizome.state.cost)
  },

  'GET /api/inference/settings': () => {
    const { response } = inferenceTarget()
    if (response) return response
    for (const record of Object.values(rhizome.state.inference.connections)) {
      if (record.pending && --record.checks <= 0) Object.assign(record, { pending: false, connected: true, message: 'Connected' })
    }
    return HttpResponse.json(inferenceStatus())
  },

  'GET /api/inference/models': ({ request }) => {
    const { response, inference } = inferenceTarget()
    if (response) return response
    const query = new URL(request.url).searchParams
    const mode = query.get('mode') || 'subscription'
    if (mode === 'api' || mode === 'local') return HttpResponse.json({ models: inference.catalogs[mode] })
    if (mode !== 'subscription') return error(400, 'Unknown inference mode')
    if (query.get('provider') !== 'chatgpt') return error(400, 'Unknown subscription provider')
    if (!inference.connections[query.get('connection')]?.connected) return error(400, 'Connect ChatGPT first')
    return HttpResponse.json({ models: inference.catalogs.subscription })
  },

  'PUT /api/inference/settings': async ({ request }) => {
    const { response, inference } = inferenceTarget(request)
    if (response) return response
    const data = await body(request)
    if (!['api', 'subscription', 'local'].includes(data.mode)) return error(400, 'Choose API, subscription, or local')
    const model = data.model
    const helper = data.helper_model || data.model
    const profile = {}
    if (data.mode === 'subscription') {
      if (data.provider !== 'chatgpt') return error(400, 'Unknown subscription provider')
      if (!inference.connections[data.connection]?.connected) return error(400, 'Connect ChatGPT first')
      Object.assign(profile, { provider: 'chatgpt', connection: data.connection })
    }
    const ids = inference.catalogs[data.mode].map((m) => m.id)
    if (!ids.includes(model) || !ids.includes(helper)) {
      return error(400, data.mode === 'api' ? 'Choose API models in API mode' : 'Choose available models for this connection')
    }
    Object.assign(profile, { model, helper_model: helper })
    if (!Number.isInteger(data.revision)) return error(400, 'Settings revision required')
    if (data.revision !== inference.revision) return error(409, 'Settings changed in another tab. Reload and try again.')
    const key = data.mode === 'subscription' ? 'subscription:chatgpt' : data.mode
    Object.assign(inference, { mode: data.mode, selected_profile: key, revision: inference.revision + 1 })
    inference.profiles[key] = profile
    return HttpResponse.json(inferenceStatus())
  },

  'PUT /api/inference/keys/:provider': async ({ request, params }) => {
    const { response, inference } = inferenceTarget(request)
    if (response) return response
    const item = inference.apiKeys?.find((k) => k.provider === params.provider)
    if (!item) return error(404, 'not found')
    const { key } = await body(request)
    if (inference.keyAnswer === 'refused') return error(400, `${item.label} does not accept this key. It was not saved.`)
    item.saved = key
    return HttpResponse.json({ ...inferenceStatus(), checked: inference.keyAnswer === 'accepted' })
  },

  'DELETE /api/inference/keys/:provider': ({ request, params }) => {
    const { response, inference } = inferenceTarget(request)
    if (response) return response
    const item = inference.apiKeys?.find((k) => k.provider === params.provider)
    if (!item) return error(404, 'not found')
    delete item.saved
    return HttpResponse.json(inferenceStatus())
  },

  'POST /api/inference/connect': async ({ request }) => {
    const { response, inference } = inferenceTarget(request)
    if (response) return response
    const data = await body(request)
    if (data.provider !== 'chatgpt') return error(400, 'Unknown subscription provider')
    const connection = data.connection || `conn-${inference.nextConnection++}`
    if (data.method === 'device') {
      const record = { pending: true, connected: false, checks: inference.deviceChecks, label: `ChatGPT · ${connection}`, message: 'Waiting for sign-in',
        method: 'device', user_code: 'ABCD-1234', url: 'https://auth.openai.com/codex/device', expires_at: Date.now() / 1000 + 900 }
      inference.connections[connection] = record
      return HttpResponse.json({ connection, method: 'device', url: record.url, user_code: record.user_code, expires_at: record.expires_at,
        instruction: "Enter this code on OpenAI's page. Waiting for you to finish there…" })
    }
    if ((data.method ?? 'browser') !== 'browser') return error(400, 'Choose an available sign-in method')
    if (!inference.browser_signin_available) return error(400, 'Connect from the browser on this application host; remote sign-in is not configured')
    inference.connections[connection] = { pending: true, connected: false, checks: inference.deviceChecks, label: `ChatGPT · ${connection}`, message: 'Waiting for sign-in' }
    return HttpResponse.json({ connection, url: 'https://auth.openai.com/authorize?x=1', instruction: 'Complete sign-in in the browser to activate Subscription mode.' })
  },

  'POST /api/inference/disconnect': async ({ request }) => {
    const { response, inference } = inferenceTarget(request)
    if (response) return response
    const data = await body(request)
    const record = inference.connections[data.connection]
    if (record) Object.assign(record, { pending: false, connected: false, message: 'Disconnected' })
    return HttpResponse.json({ message: 'Disconnected' })
  },

  'GET /api/protocol': () => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (acct.authority !== 'admin') return error(403, 'administrator access required')
    // Null stands for a node without the protocol endpoint.
    if (!rhizome.state.protocol) return error(404, 'not found')
    return HttpResponse.json(rhizome.state.protocol)
  },

  // Like Rhizome: a goal or protocol, either or both; a changed protocol makes a new version, a goal does not.
  'POST /api/protocol': async ({ request }) => {
    const acct = currentAccount()
    if (acct?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const changes = await body(request)
    const { protocol } = rhizome.state
    if (changes.protocol == null && changes.goal == null) return error(400, 'nothing to update; pass `protocol` and/or `goal`')
    if (changes.goal != null) protocol.goal = changes.goal
    if (changes.protocol != null && changes.protocol !== protocol.protocol) {
      protocol.protocol = changes.protocol
      protocol.version += 1
    }
    return HttpResponse.json(protocol)
  },

  'POST /api/rhizome/v1/settings': async ({ request }) => {
    const acct = currentAccount()
    if (acct?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const changes = await body(request)
    const settings = rhizome.state.nodeSettings
    if ('feed_listeners' in changes) {
      const limit = Number(changes.feed_listeners)
      const max = settings.feed.threads - settings.feed.reserved_threads
      if (!Number.isInteger(limit) || limit < 0 || limit > max) return error(400, `the limit can be at most ${max}; raise --threads to allow more`)
      settings.feed = { ...settings.feed, limit }
    }
    if ('model_keep_alive' in changes) {
      if (!settings.model_warmth?.choices.includes(changes.model_keep_alive)) return error(400, 'model_keep_alive must be one of default, 30m, 1h, 4h, always')
      // Saving loads the model: at once on a node that does not say it is
      // loading, otherwise after `warmChecks` looks.
      settings.model_warmth = 'loading' in settings.model_warmth
        ? { ...settings.model_warmth, choice: changes.model_keep_alive, loading: true }
        : { ...settings.model_warmth, choice: changes.model_keep_alive, loaded: true, expires_at: '2318-01-01T00:00:00Z' }
    }
    if ('name' in changes) settings.name = changes.name
    if ('iris_name' in changes) settings.iris_name = changes.iris_name
    if ('broadcasting' in changes) settings.broadcasting = changes.broadcasting
    // As Rhizome normalizes them: the address without a trailing slash, a
    // bare email address as a mailto: one.
    if ('app_url' in changes) settings.app_url = String(changes.app_url ?? '').trim().replace(/\/+$/, '')
    if ('web_push_contact' in changes) {
      const contact = String(changes.web_push_contact ?? '').trim()
      const saved = /^[^@\s:/]+@[^@\s/]+\.[^@\s/]+$/.test(contact) ? `mailto:${contact}` : contact
      settings.web_push_contact = { ...settings.web_push_contact, saved, value: saved || settings.web_push_contact.default }
    }
    if (changes.prepare_share) {
      const address = rhizome.state.shareAddresses[changes.address_scope]
      if (!address) return error(400, 'address_scope must be one of same_computer, local_network, internet')
      settings.addresses = [address]
    }
    return HttpResponse.json(settings)
  },

  'GET /api/rhizome/v1/pair/requests': () => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    return HttpResponse.json({ incoming: rhizome.state.pairRequests, outgoing: rhizome.state.pairOutgoing })
  },

  'GET /api/fourthought/exchanges': () => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    return rhizome.state.exchanges ? HttpResponse.json(rhizome.state.exchanges) : error(404, 'Not Found')
  },

  // As Rhizome's `recognition_candidates`: `speakers` also holds representations without a login.
  'GET /api/admin/source-recognition': () => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    const speakers = rhizome.state.accounts.map((a) => ({ speaker_id: a.speaker.speaker_id, name: a.speaker.display_name }))
    return HttpResponse.json({ accounts: speakers, speakers, represented: [], historical: [] })
  },

  // As Rhizome's `decide_source_tracking`: the source's held exchanges go
  // through once it is kept, and are rejected when it is declined.
  'POST /api/admin/source-recognition': async ({ request }) => {
    const { response } = adminTarget(request)
    if (response) return response
    const { key, approve } = await body(request)
    if (typeof approve !== 'boolean') return error(400, 'approval decision required')
    const queue = rhizome.state.exchanges
    if (!queue?.source_requests?.some((r) => r.key === key)) return error(404, 'speaker tracking request not found')
    rhizome.state.recognitionDecisions.push({ key, approve })
    queue.source_requests = queue.source_requests.filter((r) => r.key !== key)
    for (const row of queue.exchanges) {
      // Claims are decided on their own, as Rhizome's `decide_source_tracking` leaves them.
      const source = row.status === 'held' && row.action !== 'claim' && row.sources.find((s) => s.key === key)
      if (!source) continue
      if (!approve) row.status = 'rejected'
      else {
        source.local_speaker_id = `fourthought:speaker:remote-${key}`
        if (row.sources.every((s) => s.local_speaker_id)) row.status = 'accepted'
      }
    }
    return HttpResponse.json({ key, tracked: approve })
  },

  // As Rhizome's `decide_source_recognition`. An approval here leaves the
  // exchange held until the other node approves it too.
  'POST /api/admin/source-recognition/:eid': async ({ request, params }) => {
    const { response } = adminTarget(request)
    if (response) return response
    const row = rhizome.state.exchanges?.exchanges.find((e) => e.id === params.eid)
    if (!row) return error(404, 'exchange not found')
    if (rhizome.state.decided.includes(row.id)) return error(403, 'Exchange is outside this view')
    if (['accepted', 'rejected'].includes(row.status)) return HttpResponse.json(row)
    const { approve, sources = {} } = await body(request)
    if (approve === true) {
      const known = rhizome.state.accounts.map((a) => a.speaker.speaker_id)
      if (Object.values(sources).some((id) => id && !known.includes(id))) return error(400, 'choose an existing local speaker or create a remote representation')
      for (const source of row.sources) source.local_speaker_id ||= sources[source.key] || `fourthought:speaker:remote-${source.key}`
      row.approved = true
    } else if (approve === false) {
      row.status = 'rejected'
    } else {
      return error(400, 'approval decision required')
    }
    rhizome.state.recognitionDecisions.push({ id: row.id, approve, sources })
    return HttpResponse.json(row)
  },

  // As Rhizome's `retry_job`: an administrator sees every job.
  'POST /api/fourthought/reference-retention/:id/retry': ({ request, params }) => {
    const acct = currentAccount()
    if (!acct) return error(401, 'authentication required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const jobs = acct.authority === 'admin' ? rhizome.state.exchanges?.reference_retention ?? [] : []
    const job = jobs.find((j) => j.id === params.id)
    if (!job) return error(404, 'reference retention request not found')
    if (job.status !== 'retained') job.status = 'pending'
    return HttpResponse.json({ status: job.status })
  },

  'GET /api/admin/update/status': () => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    return rhizome.state.updateStatus ? HttpResponse.json(rhizome.state.updateStatus) : error(404, 'Not Found')
  },

  'POST /api/admin/update/check': ({ request }) => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    return rhizome.state.updateStatus ? HttpResponse.json(rhizome.state.updateStatus) : error(404, 'Not Found')
  },

  'POST /api/admin/update/apply': async ({ request }) => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    rhizome.state.updateApplied.push(await body(request))
    const { status, body: answer } = rhizome.state.updateApply
    return HttpResponse.json(answer, { status })
  },

  'GET /jot/update/status': () => {
    if (!rhizome.state.jotUpdate) return new HttpResponse('<!DOCTYPE html>', { headers: { 'content-type': 'text/html' } })
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    return HttpResponse.json(rhizome.state.jotUpdate)
  },

  'POST /jot/update/check': ({ request }) => {
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    return HttpResponse.json(rhizome.state.jotUpdate)
  },

  'POST /jot/update/apply': async ({ request }) => {
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    rhizome.state.jotUpdateApplied.push((await body(request)).target)
    const { status, body: answer } = rhizome.state.jotUpdateApply
    return HttpResponse.json(answer, { status })
  },

  // As Rhizome does: the node's id is `rhizome:` and a hex key, its fingerprint the key's first 16.
  'POST /api/rhizome/v1/peers': async ({ request }) => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const { address } = await body(request)
    if (!address || address === 'bad.test') return error(400, 'could not reach that node')
    const key = [...address].reduce((hex, ch) => hex + ch.charCodeAt(0).toString(16), '').padEnd(32, '0').slice(0, 32)
    const host = (address.match(/^(?:https?:\/\/)?([^.:/]+)/) ?? [])[1] ?? 'node'
    const pending = {
      node_id: `rhizome:${key}`,
      direction: 'outgoing',
      address,
      name: host.charAt(0).toUpperCase() + host.slice(1),
      fingerprint: key.slice(0, 16),
      requested_at: Date.now() / 1000,
      challenge: 'challenge-' + key.slice(0, 8)
    }
    rhizome.state.pairOutgoing = [...rhizome.state.pairOutgoing.filter((r) => r.node_id !== pending.node_id), pending]
    return HttpResponse.json({ request: pending, status: 'pending', fingerprint: pending.fingerprint }, { status: 202 })
  },

  'POST /api/rhizome/v1/pair/requests/:node_id/:decision': ({ request, params }) => {
    const acct = currentAccount()
    if (acct?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const asking = rhizome.state.pairRequests.find((r) => r.node_id === params.node_id)
    if (!asking) return error(404, 'pairing request not found')
    const approved = params.decision === 'approve'
    rhizome.state.pairRequests = rhizome.state.pairRequests.filter((r) => r !== asking)
    rhizome.state.pairDecisions.push({ node_id: asking.node_id, approved })
    if (approved) rhizome.state.peers.push({ node_id: asking.node_id, name: asking.name, address: asking.address })
    // As Rhizome does, the notification of the request completes.
    for (const box of Object.values(rhizome.state.feedback)) {
      for (const item of box.incoming) {
        if (item.event === 'connection' && item.sender?.node_id === asking.node_id && ['unread', 'read'].includes(item.status)) {
          item.status = 'completed'
          item.response_action = approved ? 'approved' : 'rejected'
        }
      }
    }
    return HttpResponse.json({ node_id: asking.node_id, approved })
  },

  'GET /api/admin/speakers': () => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    return HttpResponse.json({ accounts: rhizome.state.accounts.map(publicAccount) })
  },

  // As Rhizome: the speaker's name is both its login name and display name.
  'POST /api/admin/speakers': async ({ request }) => {
    const { response } = adminTarget(request)
    if (response) return response
    const { speaker_name, login_name, password, access } = await body(request)
    const name = String(speaker_name || login_name || '').trim()
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(name)) return error(400, 'login name must be 3-64 letters, numbers, dots, dashes, or underscores')
    if (String(password || '').length < 10) return error(400, 'password must be at least 10 characters')
    const grants = validGrants(access)
    if (!grants) return error(400, `unknown access grants: ${pyList(Object.keys(access).filter((k) => !CAPABILITIES.includes(k)))}`)
    if (rhizome.state.accounts.some((a) => a.account.login_name.toLowerCase() === name.toLowerCase())) return error(400, 'that login name is already in use')
    const n = rhizome.state.nextAccount++
    const acct = {
      password,
      account: { account_id: `rhizome:account:fake-${n}`, login_name: name, status: 'active', created_at: isoNow(), last_login_at: null },
      speaker: { speaker_id: `fourthought:speaker:fake-${n}`, display_name: name },
      access: { ...DEFAULT_SPEAKER_GRANTS, ...grants }
    }
    rhizome.state.accounts.push(acct)
    return HttpResponse.json({ ...publicAccount(acct), adopted_stakes: 0 }, { status: 201 })
  },

  'PUT /api/admin/speakers/:account_id': async ({ request, params }) => {
    const { response, acct } = adminTarget(request, params)
    if (response) return response
    const changes = await body(request)
    if (!acct) return error(400, 'account not found')
    if ('status' in changes) {
      if (!['active', 'suspended'].includes(changes.status)) return error(400, 'status must be active or suspended')
      acct.account.status = changes.status
      // A suspended account's sessions end.
      if (changes.status === 'suspended' && rhizome.state.session?.login_name === acct.account.login_name) rhizome.state.session = null
    }
    if ('access' in changes) {
      const grants = validGrants(changes.access)
      if (!grants) return error(400, `unknown access grants: ${pyList(Object.keys(changes.access).filter((k) => !CAPABILITIES.includes(k)))}`)
      acct.access = { ...acct.access, ...grants }
    }
    return HttpResponse.json({ ok: true })
  },

  'DELETE /api/admin/speakers/:account_id': ({ request, params }) => {
    const { response, acct } = adminTarget(request, params)
    if (response) return response
    if (!acct) return error(400, 'account not found')
    if (acct.authority === 'admin') return error(400, 'the node administrator cannot be removed here')
    // Thoughts keep their speaker; only the login goes.
    rhizome.state.accounts = rhizome.state.accounts.filter((a) => a !== acct)
    return HttpResponse.json({ ok: true, released_stakes: rhizome.state.releasedStakes })
  },

  'POST /api/admin/speakers/:account_id/reset-password': async ({ request, params }) => {
    const { response, acct } = adminTarget(request, params)
    if (response) return response
    const { new_password } = await body(request)
    if (!acct) return error(400, 'account not found')
    if (String(new_password || '').length < 10) return error(400, 'password must be at least 10 characters')
    acct.password = new_password
    if (rhizome.state.session?.login_name === acct.account.login_name) rhizome.state.session = null
    return HttpResponse.json({ ok: true })
  },

  'DELETE /api/rhizome/v1/peers/:node_id': ({ request, params }) => {
    if (currentAccount()?.authority !== 'admin') return error(403, 'administrator access required')
    if (!csrfOk(request)) return error(403, 'invalid CSRF token')
    const before = rhizome.state.peers.length
    rhizome.state.peers = rhizome.state.peers.filter((p) => p.node_id !== params.node_id)
    if (rhizome.state.peers.length === before) return error(404, 'peer is not approved')
    return HttpResponse.json({ removed: true, node_id: params.node_id })
  },

  'GET /api/rhizome/v1/peers/:node_id/search': ({ request, params }) => {
    if (!rhizome.state.peers.some((peer) => peer.node_id === params.node_id)) return error(404, 'peer is not approved')
    const p = new URL(request.url).searchParams
    const q = (p.get('q') || '').toLowerCase()
    // A peer from before `reference_id` ignores it, as `oldPeers` lists.
    const cites = rhizome.state.oldPeers.includes(params.node_id) ? null : p.get('reference_id')
    const entries = (rhizome.state.peerEntries[params.node_id] || []).filter((e) =>
      (!q || e.thought.toLowerCase().includes(q)) && (!cites || (e.references ?? []).includes(cites)))
    return HttpResponse.json({ entries, count: entries.length, total: entries.length, next_cursor: null })
  },

  'POST /api/fourthought/stake': async ({ request }) => {
    const { acct, response } = guardStakeWrite(request, 'stake')
    if (response) return response
    const data = await body(request)
    const thought = String(data.thought || '').trim()
    if (!thought) return error(400, 'thought required')
    if (isMultiClaim(thought)) return error(400, SINGLE_CLAIM_MESSAGE)
    const type = String(data.type || 'statement').trim().toLowerCase()
    if (!TYPES.includes(type)) return error(400, `type must be one of ${pyList(TYPES)}`)
    const tier = String(data.tier || 'local').trim().toLowerCase()
    if (!TIERS.includes(tier)) return error(400, `tier must be one of ${pyList(TIERS)}`)
    if (data.reply_to != null && !data.peer_id && !findEntry(data.reply_to)) {
      return error(400, `thought ${data.reply_to} not found`)
    }
    const mentions = data.mentions ?? []
    if (!Array.isArray(mentions) || mentions.length > 20) return error(400, 'mentions must be a list of at most 20')
    for (const m of mentions) {
      if (!m?.node_id || !m?.speaker_id || !m?.name) return error(400, 'each mention needs node_id, speaker_id and name')
      if (!thought.includes(`@${m.name}`)) return error(400, `mention @${m.name} is not in the thought`)
    }
    const entry = {
      id: rhizome.state.nextId++,
      thought,
      type,
      domain: data.domain || 'cognicism',
      tier,
      verity: clamp(Number(data.verity ?? 0.5), 0, 1),
      valence: clamp(Number(data.valence ?? 0), -1, 1),
      reply_to: data.reply_to == null ? null : Number(data.reply_to),
      references: data.references || [],
      ...(mentions.length ? { mentions } : {}),
      speaker_id: acct.speaker.speaker_id,
      username: acct.speaker.display_name,
      timestamp: new Date().toISOString(),
      ...(data.peer_id ? { peer_id: data.peer_id } : {}),
      ...(data.iris_assessment_receipt ? { iris_assessment_receipt: data.iris_assessment_receipt } : {})
    }
    rhizome.state.entries.push(entry)
    return HttpResponse.json(entry)
  },

  'POST /api/fourthought/vote': async ({ request }) => {
    const { acct, response } = guardStakeWrite(request, 'vote')
    if (response) return response
    const data = await body(request)
    if (!('verity' in data) || !('valence' in data)) return error(400, 'verity and valence are required')
    const verity = Number(data.verity)
    const valence = Number(data.valence)
    if (Number.isNaN(verity) || Number.isNaN(valence)) return error(400, 'verity/valence must be numeric')
    const parent = data.peer_id ? { id: data.id } : findEntry(data.id)
    if (!parent) return error(404, 'thought not found')
    const vote = {
      id: parent.id,
      verity: clamp(verity, 0, 1),
      valence: clamp(valence, -1, 1),
      speaker_id: acct.speaker.speaker_id,
      ...(data.peer_id ? { peer_id: data.peer_id } : {})
    }
    rhizome.state.votes.push(vote)
    return HttpResponse.json(vote)
  },

  'POST /api/fourthought/suggest': async ({ request }) => {
    const data = await body(request)
    const rejected = guardModelInput(request, data)
    if (rejected) return rejected
    const thought = String(data.thought || '').trim()
    if (!thought) return error(400, 'thought required')
    const providedType = String(data.provided_type || '').trim().toLowerCase()
    if (providedType && !TYPES.includes(providedType)) return error(400, 'invalid provided thought type')
    if (isMultiClaim(thought)) return error(400, SINGLE_CLAIM_MESSAGE)
    return HttpResponse.json({ ...rhizome.state.suggestion, ...(providedType ? { type: providedType } : {}) })
  },

  'POST /api/fourthought/distill': async ({ request }) => {
    const data = await body(request)
    const rejected = guardModelInput(request, data)
    if (rejected) return rejected
    const text = String(data.text || '').trim()
    if (!text) return error(400, 'text required')
    if (text.length > MAX_DISTILL) return error(400, 'text must be 50000 characters or fewer')
    const thoughts = rhizome.state.distillation ||
      text.split(/(?<=[.!?])\s+/).filter(Boolean).map((thought) => ({
        thought,
        type: thought.endsWith('?') ? 'question' : 'statement',
        domain: 'cognicism',
        verity: 0.5,
        valence: 0
      }))
    return HttpResponse.json({ thoughts })
  }
}

/**
 * msw handlers for an in-memory fake Rhizome node at `NODE`.
 *
 * The node's state is shared by every handler set and exposed as `rhizome.state`
 * (accounts, `session`, entries, votes, peers, peerEntries, suggestion,
 * distillation). Tests may mutate it directly. `rhizome.reset()` restores the
 * seed state and runs after each test from `test/setup.js`.
 *
 * Auth lives in the fake node, keyed by the latest successful login, so no
 * cookies are involved. Seed accounts: `alice` / `correct horse battery`
 * (may stake) and `reader` / `fictional reader password` (may not stake).
 *
 * @param {Record<string, Function>} [overrides] resolvers keyed by
 *   `'METHOD /path'` (for example `'GET /api/account'`), replacing the default
 *   resolver for that route. Unknown keys add a new route.
 * @returns {import('msw').HttpHandler[]}
 */
export function rhizome (overrides = {}) {
  const resolvers = { ...defaults, ...overrides }
  return Object.entries(resolvers).map(([key, resolver]) => {
    const [method, path] = key.split(' ')
    return http[method.toLowerCase()](NODE + path, resolver)
  })
}

rhizome.state = createState()

/** Restores the fake node to its seed state. */
rhizome.reset = () => {
  rhizome.state = createState()
}

/**
 * Logs `login_name` in on the fake node without a request and returns the
 * login payload, including `csrf_token`.
 */
rhizome.signIn = (login_name = 'alice') => {
  if (!rhizome.state.accounts.some((a) => a.account.login_name === login_name)) {
    throw new Error(`no seed account ${login_name}`)
  }
  rhizome.state.session = { login_name, csrf_token: `csrf-${rhizome.state.nextCsrf++}` }
  return payload(currentAccount())
}

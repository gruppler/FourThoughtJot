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
      account: { account_id: 'acct-alice', login_name: 'alice', authority: 'member' },
      speaker: { speaker_id: 'spk-alice', display_name: 'Alice' },
      access: { stake: true, use_paid_models: true, use_local_models: true }
    },
    {
      password: 'fictional reader password',
      account: { account_id: 'acct-reader', login_name: 'reader', authority: 'member' },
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
    distillation: null
  }
}

const error = (status, message) => HttpResponse.json({ error: message }, { status })

function currentAccount () {
  const { session, accounts } = rhizome.state
  return session ? accounts.find((a) => a.account.login_name === session.login_name) || null : null
}

function payload (acct) {
  return {
    authenticated: true,
    account: { ...acct.account },
    speaker: { ...acct.speaker },
    access: { ...acct.access },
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
  'GET /api/account': () => {
    const acct = currentAccount()
    return HttpResponse.json(acct ? payload(acct) : { authenticated: false })
  },

  'POST /api/account/login': async ({ request }) => {
    const { login_name: name = '', password = '' } = await body(request)
    const acct = rhizome.state.accounts.find(
      (a) => a.account.login_name.toLowerCase() === String(name).trim().toLowerCase() && a.password === password
    )
    if (!acct) return error(401, 'invalid login name or password')
    rhizome.state.session = { login_name: acct.account.login_name, csrf_token: `csrf-${rhizome.state.nextCsrf++}` }
    return HttpResponse.json(payload(acct))
  },

  'POST /api/account/logout': ({ request }) => {
    if (currentAccount() && !csrfOk(request)) return error(403, 'invalid CSRF token')
    rhizome.state.session = null
    return HttpResponse.json({ authenticated: false })
  },

  'GET /api/fourthought/list': ({ request }) => {
    const p = new URL(request.url).searchParams
    const tier = (p.get('tier') || '').toLowerCase()
    if (tier && !TIERS.includes(tier)) return error(400, `tier must be one of ${pyList(TIERS)}`)
    const limit = clamp(parseInt(p.get('limit') || '100', 10) || 100, 1, 500)
    const q = (p.get('q') || '').toLowerCase()
    const after = p.get('after') ? Date.parse(p.get('after')) : null
    const roots = ['1', 'true', 'yes'].includes((p.get('roots') || '').toLowerCase())
    const matches = rhizome.state.entries
      .filter((e) =>
        (!tier || e.tier === tier) &&
        (!p.get('type') || e.type === p.get('type')) &&
        (!p.get('domain') || e.domain === p.get('domain')) &&
        (!p.get('speaker_id') || e.speaker_id === p.get('speaker_id')) &&
        (!p.get('reply_to') || String(e.reply_to) === p.get('reply_to')) &&
        (!roots || e.reply_to === null) &&
        // Like Rhizome, `after` compares instants, strictly.
        (after === null || Date.parse(e.timestamp) > after) &&
        (!q || e.thought.toLowerCase().includes(q)))
      .sort((a, b) => b.id - a.id)
    const cursor = p.get('cursor')
    let entries = matches.filter((e) => !cursor || e.id < Number(cursor)).slice(0, limit)
    if (p.get('include_reply_counts') === '1') {
      entries = entries.map((e) => ({ ...e, reply_count: rhizome.state.entries.filter((r) => r.reply_to === e.id).length }))
    }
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
    let nodes = rhizome.state.entries.filter((e) => ids.has(e.id))
    if (p.get('include_origin') === '1') nodes = nodes.map(withOrigin)
    return HttpResponse.json({ root: nodes.find((n) => n.id === root.id), focus_id: focus.id, nodes })
  },

  'GET /api/fourthought/reference': ({ request }) => {
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return error(400, 'id required')
    const entry = findEntry(id)
    return entry ? HttpResponse.json({ entry }) : error(404, 'referenced thought unavailable')
  },

  'GET /api/fourthought/votes': ({ request }) => {
    const parent = findEntry(new URL(request.url).searchParams.get('id'))
    return parent ? HttpResponse.json(voteSummary(parent)) : error(404, 'thought not found')
  },

  'GET /api/fourthought/speakers': () => {
    const seen = new Map()
    for (const e of rhizome.state.entries) {
      if (!seen.has(e.speaker_id)) seen.set(e.speaker_id, { speaker_id: e.speaker_id, display_name: e.username })
    }
    return HttpResponse.json({ speakers: [...seen.values()] })
  },

  'GET /api/rhizome/v1/peers': () => HttpResponse.json({ peers: rhizome.state.peers }),

  'GET /api/rhizome/v1/peers/:node_id/search': ({ request, params }) => {
    if (!rhizome.state.peers.some((peer) => peer.node_id === params.node_id)) return error(404, 'peer is not approved')
    const q = (new URL(request.url).searchParams.get('q') || '').toLowerCase()
    const entries = (rhizome.state.peerEntries[params.node_id] || []).filter((e) => !q || e.thought.toLowerCase().includes(q))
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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { createClient } from 'src/services/rhizome/client.js'
import { fetchTransport } from 'src/services/rhizome/transport.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'

/** Client over the fake node; records each request's method, path, query, CSRF header and body. */
function setup ({ csrf = null, refreshed = null } = {}) {
  const requests = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    const entry = {
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      csrf: request.headers.get('X-Rhizome-CSRF'),
      body: undefined
    }
    requests.push(entry)
    if (request.method !== 'GET') {
      request.clone().text().then((text) => { entry.body = text ? JSON.parse(text) : undefined })
    }
  })
  const state = { csrf }
  const getCsrf = vi.fn(() => state.csrf)
  const refreshCsrf = vi.fn(async () => {
    state.csrf = typeof refreshed === 'function' ? refreshed() : refreshed
    return state.csrf
  })
  const transport = vi.fn(fetchTransport(NODE))
  const client = createClient({ transport, getCsrf, refreshCsrf })
  return { client, requests, getCsrf, refreshCsrf, transport, state }
}

afterEach(() => server.events.removeAllListeners())

const signedIn = (opts = {}) => {
  const { csrf_token } = rhizome.signIn(opts.login ?? 'alice')
  return setup({ csrf: csrf_token, ...opts })
}

describe('createClient: endpoints', () => {
  it('account() GETs /api/account', async () => {
    const { client, requests } = setup()
    expect(await client.account()).toEqual({ authenticated: false })
    expect(requests).toEqual([{ method: 'GET', path: '/api/account', query: {}, csrf: null, body: undefined }])
  })

  it('login() POSTs credentials to /api/account/login', async () => {
    const { client, requests } = setup()
    const data = await client.login('alice', 'correct horse battery')
    expect(data).toMatchObject({ authenticated: true, account: { login_name: 'alice' }, csrf_token: 'csrf-1' })
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/api/account/login',
      body: { login_name: 'alice', password: 'correct horse battery' }
    })
  })

  it('logout() POSTs {} to /api/account/logout with the CSRF token', async () => {
    const { client, requests } = signedIn()
    expect(await client.logout()).toEqual({ authenticated: false })
    expect(requests[0]).toEqual({ method: 'POST', path: '/api/account/logout', query: {}, csrf: 'csrf-1', body: {} })
    expect(rhizome.state.session).toBeNull()
  })

  it('list() GETs /api/fourthought/list with reply counts and origin forced on', async () => {
    const { client, requests } = setup()
    const data = await client.list({ tier: 'local', include_reply_counts: 0, include_origin: 0, q: '' })
    expect(requests[0]).toMatchObject({
      method: 'GET',
      path: '/api/fourthought/list',
      query: { tier: 'local', include_reply_counts: '1', include_origin: '1' }
    })
    expect(data.entries.map((e) => e.id)).toEqual([2, 1])
    expect(data.entries[1]).toMatchObject({ reply_count: 1, is_original: true })
  })

  it('list() passes the cursor through unchanged', async () => {
    const { client, requests } = setup()
    const data = await client.list({ cursor: 'b3BhcXVl' })
    expect(requests[0].query.cursor).toBe('b3BhcXVl')
    expect(data.entries).toEqual([])
  })

  it('list() works with no query', async () => {
    const { client, requests } = setup()
    const data = await client.list()
    expect(requests[0].query).toEqual({ include_reply_counts: '1', include_origin: '1' })
    expect(data.count).toBe(3)
  })

  it('thread() GETs /api/fourthought/thread with include_origin and optional peer_id', async () => {
    const { client, requests } = setup()
    const data = await client.thread(2)
    expect(data).toMatchObject({ focus_id: 2, root: { id: 1, is_original: true } })
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/fourthought/thread', query: { id: '2', include_origin: '1' } })
    await client.thread(1, 'peer-1')
    expect(requests[1].query).toEqual({ id: '1', include_origin: '1', peer_id: 'peer-1' })
  })

  it('reference() GETs /api/fourthought/reference with optional peer_id', async () => {
    const { client, requests } = setup()
    expect(await client.reference(3)).toMatchObject({ entry: { id: 3 } })
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/fourthought/reference', query: { id: '3' } })
    await client.reference(1, 'peer-1')
    expect(requests[1].query).toEqual({ id: '1', peer_id: 'peer-1' })
  })

  it('votes() GETs /api/fourthought/votes with optional peer_id', async () => {
    const { client, requests } = setup()
    expect(await client.votes(1)).toMatchObject({ original: { verity: 0.5, valence: 0 }, aggregate: null, iris: null })
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/fourthought/votes', query: { id: '1' } })
    await client.votes(1, 'peer-1')
    expect(requests[1].query).toEqual({ id: '1', peer_id: 'peer-1' })
  })

  it('speakers() GETs /api/fourthought/speakers', async () => {
    const { client, requests } = setup()
    expect((await client.speakers()).speakers).toHaveLength(2)
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/fourthought/speakers', query: {} })
  })

  it('peers() GETs /api/rhizome/v1/peers', async () => {
    const { client, requests } = setup()
    expect(await client.peers()).toEqual({ peers: rhizome.state.peers })
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/rhizome/v1/peers' })
  })

  it('peerSearch() GETs /api/rhizome/v1/peers/:node_id/search with the query', async () => {
    const { client, requests } = setup()
    const data = await client.peerSearch('peer-1', { q: 'peer' })
    expect(data.entries.map((e) => e.id)).toEqual([101])
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/api/rhizome/v1/peers/peer-1/search', query: { q: 'peer' } })
  })

  it('peerSearch() URL-encodes node_id and accepts no query', async () => {
    let seen
    server.use(http.get(NODE + '/api/rhizome/v1/peers/:node_id/search', ({ request, params }) => {
      seen = { url: request.url, node_id: params.node_id }
      return HttpResponse.json({ entries: [] })
    }))
    const { client } = setup()
    await client.peerSearch('rhizome:peer/x')
    expect(seen.url).toBe(NODE + '/api/rhizome/v1/peers/rhizome%3Apeer%2Fx/search')
  })

  it('adminSpeakers() and its changes use /api/admin/speakers, URL-encoding the account id', async () => {
    const { client, requests } = signedIn({ login: 'ada' })
    const id = 'rhizome:account:x/1'
    await client.adminSpeakers()
    await client.createSpeaker({ speaker_name: 'grace', password: 'fictional password', access: { stake: true } }).catch(() => {})
    await client.updateSpeaker(id, { status: 'suspended' }).catch(() => {})
    await client.resetSpeakerPassword(id, 'fictional password').catch(() => {})
    await client.removeSpeaker(id).catch(() => {})
    const encoded = '/api/admin/speakers/rhizome%3Aaccount%3Ax%2F1'
    expect(requests.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      { method: 'GET', path: '/api/admin/speakers', body: undefined },
      { method: 'POST', path: '/api/admin/speakers', body: { speaker_name: 'grace', password: 'fictional password', access: { stake: true } } },
      { method: 'PUT', path: encoded, body: { status: 'suspended' } },
      { method: 'POST', path: encoded + '/reset-password', body: { new_password: 'fictional password' } },
      { method: 'DELETE', path: encoded, body: undefined }
    ])
  })

  it('stake() POSTs the payload to /api/fourthought/stake', async () => {
    const { client, requests } = signedIn()
    const payload = { thought: 'The tide turned.', type: 'statement', tier: 'local', verity: 0.8, valence: 0.1, peer_id: 'peer-1', reply_to: 101 }
    const entry = await client.stake(payload)
    expect(entry).toMatchObject({ id: 4, thought: 'The tide turned.', peer_id: 'peer-1' })
    expect(requests[0]).toEqual({ method: 'POST', path: '/api/fourthought/stake', query: {}, csrf: 'csrf-1', body: payload })
  })

  it('vote() POSTs to /api/fourthought/vote, with peer_id only when set', async () => {
    const { client, requests } = signedIn()
    expect(await client.vote({ id: 1, verity: 0.9, valence: 0.3 })).toMatchObject({ id: 1, verity: 0.9, valence: 0.3 })
    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/api/fourthought/vote',
      query: {},
      csrf: 'csrf-1',
      body: { id: 1, verity: 0.9, valence: 0.3 }
    })
    await client.vote({ id: 101, verity: 0, valence: -1, peer_id: 'peer-1' })
    expect(requests[1].body).toEqual({ id: 101, verity: 0, valence: -1, peer_id: 'peer-1' })
  })

  it('vote() clamps verity to [0,1] and valence to [-1,1] before sending', async () => {
    const { client, requests } = signedIn()
    await client.vote({ id: 1, verity: 1.2, valence: -3 })
    await client.vote({ id: 1, verity: -0.5, valence: 7 })
    expect(requests.map((r) => r.body)).toEqual([
      { id: 1, verity: 1, valence: -1 },
      { id: 1, verity: 0, valence: 1 }
    ])
  })

  it('suggest() POSTs to /api/fourthought/suggest', async () => {
    const { client, requests } = signedIn()
    const data = await client.suggest({ thought: 'The river is rising.', tier: 'local', provided_type: 'prediction' })
    expect(data).toMatchObject({ type: 'prediction', iris_assessment_receipt: 'receipt-1' })
    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/api/fourthought/suggest',
      query: {},
      csrf: 'csrf-1',
      body: { thought: 'The river is rising.', tier: 'local', provided_type: 'prediction' }
    })
  })

  it('suggest() leaves provided_type out when unset', async () => {
    const { client, requests } = signedIn()
    await client.suggest({ thought: 'The river is rising.', tier: 'global' })
    expect(requests[0].body).toEqual({ thought: 'The river is rising.', tier: 'global' })
  })

  it('distill() POSTs to /api/fourthought/distill', async () => {
    const { client, requests } = signedIn()
    const data = await client.distill({ text: 'One. Two?', tier: 'private' })
    expect(data.thoughts.map((t) => t.type)).toEqual(['statement', 'question'])
    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/api/fourthought/distill',
      query: {},
      csrf: 'csrf-1',
      body: { text: 'One. Two?', tier: 'private' }
    })
  })

  it('distill() accepts exactly 50000 characters', async () => {
    const { client, requests } = signedIn()
    await client.distill({ text: 'a'.repeat(50000), tier: 'local' })
    expect(requests).toHaveLength(1)
  })

  it('distill() rejects more than 50000 characters without calling the transport', async () => {
    const { client, transport } = signedIn()
    const err = await client.distill({ text: 'a'.repeat(50001), tier: 'local' }).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: 'validation', status: 0, message: 'text must be 50000 characters or fewer' })
    expect(transport).not.toHaveBeenCalled()
  })
})

describe('createClient: optional fields', () => {
  it('peerContext() GETs /api/rhizome/v1/peers/:node_id/context, URL-encoding node_id', async () => {
    let seen
    server.use(http.get(NODE + '/api/rhizome/v1/peers/:node_id/context', ({ request, params }) => {
      seen = { url: request.url, node_id: params.node_id }
      return HttpResponse.json({ node: { name: 'Peer' } })
    }))
    const { client } = setup()
    expect(await client.peerContext('rhizome:peer/x')).toEqual({ node: { name: 'Peer' } })
    expect(seen).toEqual({ url: NODE + '/api/rhizome/v1/peers/rhizome%3Apeer%2Fx/context', node_id: 'rhizome:peer/x' })
  })

  it('exportCsv() resolves the CSV text, or empty text when the node answers something other than text', async () => {
    const { client } = signedIn()
    expect(await client.exportCsv()).toMatch(/^id,thought\r\n/)
    server.use(http.get(NODE + '/api/fourthought/export.csv', () => HttpResponse.json({ entries: [] })))
    expect(await client.exportCsv({ scope: 'all' })).toBe('')
  })

  it('connectSubscription() sends the connection to sign in again, and leaves it out for a new one', async () => {
    const bodies = []
    server.use(http.post(NODE + '/api/inference/connect', async ({ request }) => {
      bodies.push(await request.json())
      return HttpResponse.json({ connection: 'conn-1', url: 'https://auth.test/', instruction: 'Sign in' })
    }))
    const { client } = signedIn({ login: 'ada' })
    await client.connectSubscription('chatgpt', 'device', 'conn-1')
    await client.connectSubscription('chatgpt', 'browser')
    expect(bodies).toEqual([
      { provider: 'chatgpt', method: 'device', connection: 'conn-1' },
      { provider: 'chatgpt', method: 'browser' }
    ])
  })

  it('chatRun() leaves confirm_stakes out when stakes are saved without asking', async () => {
    const bodies = []
    server.use(http.post(NODE + '/api/chat/run', async ({ request }) => {
      bodies.push(await request.json())
      return HttpResponse.json({ run_id: 'run-1', status: 'queued' })
    }))
    const { client } = signedIn()
    expect(await client.chatRun({ prompt: 'Hi', history: [], confirm_stakes: false })).toEqual({ run_id: 'run-1', status: 'queued' })
    expect(bodies).toEqual([{ prompt: 'Hi', max_steps: 4, agent_kwargs: { history: [] } }])
  })
})

describe('createClient: CSRF', () => {
  it('sends X-Rhizome-CSRF on every write and never on a GET', async () => {
    const { client, requests, getCsrf } = signedIn()
    await client.account()
    await client.list()
    await client.vote({ id: 1, verity: 0.5, valence: 0 })
    expect(requests.map((r) => [r.method, r.csrf])).toEqual([['GET', null], ['GET', null], ['POST', 'csrf-1']])
    expect(getCsrf).toHaveBeenCalledTimes(1)
  })

  it('omits the header on a write when getCsrf() returns null or an empty string', async () => {
    const { client, requests, state } = setup()
    await client.login('alice', 'correct horse battery')
    state.csrf = ''
    await client.login('alice', 'correct horse battery')
    expect(requests.map((r) => r.csrf)).toEqual([null, null])
  })

  it('on a csrf error refreshes once and retries once with the new token', async () => {
    rhizome.signIn('alice')
    const { client, requests, refreshCsrf } = setup({ csrf: 'stale', refreshed: () => rhizome.state.session.csrf_token })
    const entry = await client.stake({ thought: 'One claim.', tier: 'local' })
    expect(entry).toMatchObject({ thought: 'One claim.' })
    expect(refreshCsrf).toHaveBeenCalledTimes(1)
    expect(requests.map((r) => [r.path, r.csrf])).toEqual([
      ['/api/fourthought/stake', 'stale'],
      ['/api/fourthought/stake', 'csrf-1']
    ])
    expect(requests[1].body).toEqual(requests[0].body)
  })

  it.each([null, ''])('throws the original csrf error without resending when the refresh returns %j', async (refreshed) => {
    rhizome.signIn('alice')
    const { client, requests, refreshCsrf } = setup({ csrf: 'stale', refreshed })
    const original = new RhizomeError('csrf', { status: 403, message: 'invalid CSRF token' })
    const err = await client.vote({ id: 1, verity: 0.5, valence: 0 }).catch((e) => e)
    expect(refreshCsrf).toHaveBeenCalledTimes(1)
    expect(requests.map((r) => r.csrf)).toEqual(['stale'])
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: original.kind, status: original.status, message: original.message })
    expect(rhizome.state.votes).toEqual([])
  })

  it('hands the refresh the generation read when the write was sent', async () => {
    rhizome.signIn('alice')
    const getEpoch = vi.fn().mockReturnValueOnce(7).mockReturnValue(8)
    const refreshCsrf = vi.fn(async () => null)
    const client = createClient({ transport: fetchTransport(NODE), getCsrf: () => 'stale', getEpoch, refreshCsrf })
    const err = await client.stake({ thought: 'One claim.', tier: 'local' }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'csrf' })
    expect(getEpoch).toHaveBeenCalledTimes(1)
    expect(refreshCsrf).toHaveBeenCalledWith(7)
  })

  it('hands the refresh generation 0 without getEpoch', async () => {
    rhizome.signIn('alice')
    const { client, refreshCsrf } = setup({ csrf: 'stale' })
    await client.vote({ id: 1, verity: 0.5, valence: 0 }).catch((e) => e)
    expect(refreshCsrf).toHaveBeenCalledWith(0)
  })

  it('throws the second csrf error without refreshing again', async () => {
    rhizome.signIn('alice')
    const { client, requests, refreshCsrf } = setup({ csrf: 'stale', refreshed: 'still-stale' })
    const err = await client.stake({ thought: 'One claim.', tier: 'local' }).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: 'csrf', status: 403, message: 'invalid CSRF token' })
    expect(refreshCsrf).toHaveBeenCalledTimes(1)
    expect(requests).toHaveLength(2)
  })

  it("throws the retry's error whatever its kind", async () => {
    rhizome.signIn('alice')
    const { client, refreshCsrf } = setup({
      csrf: 'stale',
      refreshed: () => {
        rhizome.state.session = null
        return 'fresh'
      }
    })
    const err = await client.stake({ thought: 'One claim.', tier: 'local' }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'auth', status: 401, message: 'log in to stake' })
    expect(refreshCsrf).toHaveBeenCalledTimes(1)
  })

  it('propagates a refresh failure', async () => {
    rhizome.signIn('alice')
    const { client, requests, refreshCsrf } = setup({ csrf: 'stale' })
    refreshCsrf.mockRejectedValueOnce(new RhizomeError('network', { message: 'offline' }))
    const err = await client.stake({ thought: 'One claim.', tier: 'local' }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'network', message: 'offline' })
    expect(requests).toHaveLength(1)
  })

  it('throws a csrf error on a GET without refreshing', async () => {
    server.use(http.get(NODE + '/api/account', () => HttpResponse.json({ error: 'Invalid CSRF token' }, { status: 403 })))
    const { client, requests, refreshCsrf } = setup()
    const err = await client.account().catch((e) => e)
    expect(err).toMatchObject({ kind: 'csrf', status: 403 })
    expect(refreshCsrf).not.toHaveBeenCalled()
    expect(requests).toHaveLength(1)
  })

  it('does not refresh on a non-csrf write error', async () => {
    const { client, refreshCsrf } = signedIn({ login: 'reader' })
    const err = await client.stake({ thought: 'One claim.', tier: 'local' }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'forbidden', status: 403, message: 'staking is not enabled for this account' })
    expect(refreshCsrf).not.toHaveBeenCalled()
  })
})

describe('createClient: errors', () => {
  it.each([
    ['auth', 401, 'log in first'],
    ['origin', 403, 'cross-origin operator requests are not allowed'],
    ['forbidden', 403, 'no access'],
    ['validation', 400, 'thought required'],
    ['notFound', 404, 'thought 9 not found'],
    ['rateLimited', 429, 'too many login attempts'],
    ['server', 500, 'boom'],
    ['server', 502, 'bad gateway']
  ])('throws kind %s for %i with data.error as the message', async (kind, status, message) => {
    server.use(http.get(NODE + '/api/fourthought/speakers', () => HttpResponse.json({ error: message }, { status })))
    const { client } = setup()
    const err = await client.speakers().catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind, status, message, data: { error: message } })
  })

  it('maps real fake-node errors', async () => {
    const { client } = setup()
    expect(await client.login('alice', 'wrong').catch((e) => e)).toMatchObject({ kind: 'auth', status: 401, message: 'invalid login name or password' })
    expect(await client.thread(99).catch((e) => e)).toMatchObject({ kind: 'notFound', status: 404, message: 'thought 99 not found' })
    expect(await client.list({ tier: 'bogus' }).catch((e) => e)).toMatchObject({ kind: 'validation', status: 400 })
  })

  it('returns data for any status below 400', async () => {
    server.use(http.get(NODE + '/api/account', () => new HttpResponse(null, { status: 204 })))
    const { client } = setup()
    expect(await client.account()).toBeNull()
  })

  it('passes transport errors through', async () => {
    server.use(http.get(NODE + '/api/account', () => HttpResponse.error()))
    const { client } = setup()
    expect(await client.account().catch((e) => e)).toMatchObject({ kind: 'network' })
  })
})

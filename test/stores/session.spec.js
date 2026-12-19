import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { installWebExt } from '../fakes/webext.js'
import { FakeBroadcastChannel } from '../fakes/broadcast-channel.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { resetRhizome, useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'

const ALICE = ['alice', 'correct horse battery']

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

/** Every IndexedDB key and value, so tests can assert what was persisted. */
async function persisted () {
  const kv = getKV()
  const out = {}
  for (const key of Object.values(KEYS)) {
    const value = await kv.get(key)
    if (value !== undefined) out[key] = value
  }
  return out
}

const failWith = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

const offline = (route) => server.use(...rhizome({ [route]: () => HttpResponse.error() }))

describe('useRhizome', () => {
  it('is a singleton until resetRhizome()', () => {
    const a = useRhizome()
    expect(useRhizome()).toBe(a)
    resetRhizome()
    expect(useRhizome()).not.toBe(a)
  })

  it('talks to the page origin outside bex mode', async () => {
    expect(await useRhizome().account()).toEqual({ authenticated: false })
  })

  it('relays through the background in bex mode', async () => {
    vi.stubEnv('MODE', 'bex')
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(async () => ({ ok: true, res: { status: 200, data: { relayed: true } } }))
    expect(await useRhizome().account()).toEqual({ relayed: true })
    expect(fake.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'rhizome',
      req: expect.objectContaining({ method: 'GET', path: '/api/account' })
    })
  })

  it('prefers chrome when there is no browser global', async () => {
    vi.stubEnv('MODE', 'bex')
    const fake = installWebExt()
    delete globalThis.browser
    fake.runtime.onMessage.addListener(async () => ({ ok: true, res: { status: 200, data: { via: 'chrome' } } }))
    expect(await useRhizome().account()).toEqual({ via: 'chrome' })
  })

  it('sends the session csrf token and refreshes it through the store', async () => {
    const session = useSessionStore()
    await session.login(...ALICE)
    rhizome.state.session.csrf_token = 'rotated'
    const entry = await useRhizome().stake({ thought: 'One claim.', tier: 'local' })
    expect(entry.thought).toBe('One claim.')
    expect(session.csrfToken).toBe('rotated')
  })

  it('never resends a write after another account signed in on the cookie', async () => {
    const session = useSessionStore()
    await session.login(...ALICE)
    const reader = rhizome.signIn('reader')
    const stakes = []
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/api/fourthought/stake') stakes.push(request)
    })
    const err = await useRhizome().stake({ thought: 'One claim.', tier: 'local' }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'csrf' })
    expect(stakes).toHaveLength(1)
    expect(rhizome.state.entries.some((e) => e.thought === 'One claim.')).toBe(false)
    expect(session.displayName).toBe('Reader')
    expect(session.csrfToken).toBe(reader.csrf_token)
  })
})

describe('session store', () => {
  it('starts unknown and empty', () => {
    const session = useSessionStore()
    expect(session.status).toBe('unknown')
    expect(session.account).toBeNull()
    expect(session.access).toBeNull()
    expect(session.csrfToken).toBeNull()
    expect(session.canStake).toBe(false)
    expect(session.canChat).toBe(false)
    expect(session.speakerId).toBeNull()
    expect(session.displayName).toBe('')
    expect(session.lastError).toBeNull()
  })

  describe('init', () => {
    it('loads an authenticated account', async () => {
      const signed = rhizome.signIn('alice')
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('authenticated')
      expect(session.account).toEqual({ account: signed.account, speaker: signed.speaker })
      expect(session.access).toEqual(signed.access)
      expect(session.csrfToken).toBe(signed.csrf_token)
      expect(session.canStake).toBe(true)
      expect(session.displayName).toBe('Alice')
      expect(session.nodeUrl).toBe(NODE)
    })

    it('is anonymous when the node says so', async () => {
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toBeNull()
    })

    it('is anonymous on an auth error', async () => {
      failWith('GET /api/account', 401, 'authentication required')
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toBeNull()
    })

    it('keeps the persisted display account and reports a network error', async () => {
      const display = { account: { login_name: 'alice' }, speaker: { display_name: 'Alice' } }
      await getKV().set(KEYS.account, display)
      offline('GET /api/account')
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.account).toEqual(display)
      expect(session.displayName).toBe('Alice')
      expect(session.lastError).toEqual({ kind: 'network', message: expect.any(String) })
    })

    it('reports a permission error from the background', async () => {
      vi.stubEnv('MODE', 'bex')
      const fake = installWebExt()
      fake.state.storage[KEYS.nodeUrl] = NODE
      fake.runtime.onMessage.addListener(async () => ({
        ok: false,
        error: { kind: 'permission', status: 0, message: 'Grant access', data: null }
      }))
      const session = useSessionStore()
      await session.init()
      expect(session.nodeUrl).toBe(NODE)
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toEqual({ kind: 'permission', message: 'Grant access' })
    })

    it('reports a server error without throwing', async () => {
      failWith('GET /api/account', 500, 'boom')
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toEqual({ kind: 'server', message: 'boom' })
    })

    it('asks the node again after failing to reach it', async () => {
      offline('GET /api/account')
      const session = useSessionStore()
      await session.init()
      server.resetHandlers()
      rhizome.signIn('alice')
      await session.init()
      expect(session.status).toBe('authenticated')
      expect(session.lastError).toBeNull()
    })

    it('clears lastError on login', async () => {
      offline('GET /api/account')
      const session = useSessionStore()
      await session.init()
      expect(session.lastError).not.toBeNull()
      server.resetHandlers()
      await session.login(...ALICE)
      expect(session.lastError).toBeNull()
    })

    it('clears lastError when a retry is answered anonymous', async () => {
      offline('GET /api/account')
      const session = useSessionStore()
      await session.init()
      expect(session.lastError).not.toBeNull()
      server.resetHandlers()
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toBeNull()
    })

    it('clears lastError when a retry is answered with an auth error', async () => {
      offline('GET /api/account')
      const session = useSessionStore()
      await session.init()
      expect(session.lastError).not.toBeNull()
      failWith('GET /api/account', 401, 'authentication required')
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toBeNull()
    })

    it('is anonymous in bex mode without a saved node, without a request', async () => {
      vi.stubEnv('MODE', 'bex')
      const fake = installWebExt()
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('anonymous')
      expect(session.nodeUrl).toBeNull()
      expect(fake.runtime.sendMessage).not.toHaveBeenCalled()
    })

    it('shares one request between concurrent and later calls', async () => {
      const seen = vi.fn()
      server.events.on('request:start', seen)
      const session = useSessionStore()
      await Promise.all([session.init(), session.init()])
      await session.init()
      expect(seen).toHaveBeenCalledTimes(1)
    })
  })

  describe('login', () => {
    it('sets the state and persists only display data', async () => {
      const session = useSessionStore()
      const payload = await session.login(...ALICE)
      expect(payload.authenticated).toBe(true)
      expect(session.status).toBe('authenticated')
      expect(session.csrfToken).toBe(payload.csrf_token)
      expect(session.access).toEqual(payload.access)
      expect(session.lastError).toBeNull()
      const stored = await persisted()
      expect(stored).toEqual({ [KEYS.account]: { account: payload.account, speaker: payload.speaker } })
      expect(Object.keys(stored).some((k) => /csrf/i.test(k))).toBe(false)
      expect(JSON.stringify(stored)).not.toContain(payload.csrf_token)
      expect(JSON.stringify(stored)).not.toContain('correct horse battery')
    })

    it('throws auth on a wrong password and stays anonymous', async () => {
      const session = useSessionStore()
      await session.init()
      const err = await session.login('alice', 'nope').catch((e) => e)
      expect(err).toBeInstanceOf(RhizomeError)
      expect(err.kind).toBe('auth')
      expect(err.message).toBe('invalid login name or password')
      expect(session.status).toBe('anonymous')
      expect(await persisted()).toEqual({})
    })

    it('throws rateLimited on 429', async () => {
      failWith('POST /api/account/login', 429, 'too many login attempts; try again later')
      const session = useSessionStore()
      await expect(session.login(...ALICE)).rejects.toMatchObject({ kind: 'rateLimited' })
    })

    it('can stake only with the stake grant', async () => {
      const session = useSessionStore()
      await session.login('reader', 'fictional reader password')
      expect(session.canStake).toBe(false)
      expect(session.displayName).toBe('Reader')
    })

    it('can chat only with the agent grant and some model to run it on', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      expect(session.canChat).toBe(true)
      expect(session.speakerId).toBe('spk-alice')
      await session.login('reader', 'fictional reader password')
      expect(session.canChat).toBe(false)
      const grants = rhizome.state.accounts.find((a) => a.account.login_name === 'reader').access
      Object.assign(grants, { use_agents: true, use_subscription_models: true })
      await session.login('reader', 'fictional reader password')
      expect(session.canChat).toBe(true)
      Object.assign(grants, { use_subscription_models: false })
      await session.login('reader', 'fictional reader password')
      expect(session.canChat).toBe(false)
    })
  })

  describe('logout', () => {
    it('clears the state and the persisted account', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      await session.logout()
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
      expect(session.access).toBeNull()
      expect(session.csrfToken).toBeNull()
      expect(rhizome.state.session).toBeNull()
      expect(await persisted()).toEqual({})
    })

    it('clears the state even when the request fails', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      offline('POST /api/account/logout')
      await expect(session.logout()).resolves.toBeUndefined()
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
      expect(session.lastError).toEqual({ kind: 'network', message: expect.any(String) })
      expect(await persisted()).toEqual({})
    })

    it('removes the saved feed page, also when the request fails', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      await getKV().set(KEYS.feedLastPage, { entries: [{ id: 1 }] })
      await session.logout()
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
      await session.login(...ALICE)
      await getKV().set(KEYS.feedLastPage, { entries: [{ id: 1 }] })
      offline('POST /api/account/logout')
      await session.logout()
      expect(await getKV().get(KEYS.feedLastPage)).toBeUndefined()
    })

    it('removes the saved draft', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      await getKV().set(KEYS.draft, { speakerId: 'spk-alice', nodeUrl: NODE, thought: 'unsent' })
      await session.logout()
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
    })

    it('logs out when the saved feed page cannot be removed', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const remove = vi.spyOn(getKV(), 'remove')
      remove.mockImplementation((key) => key === KEYS.feedLastPage ? Promise.reject(new Error('broken')) : Promise.resolve())
      await expect(session.logout()).resolves.toBeUndefined()
      expect(session.status).toBe('anonymous')
      expect(remove).toHaveBeenCalledWith(KEYS.feedLastPage)
    })

    it('clears a previous lastError when the request succeeds', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      offline('POST /api/account/logout')
      await session.logout()
      server.resetHandlers()
      await session.login(...ALICE)
      await session.logout()
      expect(session.lastError).toBeNull()
    })
  })

  describe('expire', () => {
    it('drops the credentials but keeps every persisted key', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      await getKV().set(KEYS.draft, { thought: 'unsent' })
      await getKV().set(KEYS.feedLastPage, { entries: [{ id: 1 }] })
      const before = await persisted()
      session.expire()
      expect(session.status).toBe('anonymous')
      expect(session.csrfToken).toBeNull()
      expect(session.access).toBeNull()
      expect(await persisted()).toEqual(before)
    })

    it('neither announces nor starts a generation unless the session is authenticated', async () => {
      const session = useSessionStore()
      await session.init()
      expect(session.status).toBe('anonymous')
      const anonymous = session.generation()
      FakeBroadcastChannel.posted = []
      session.expire()
      expect(session.generation()).toBe(anonymous)
      expect(FakeBroadcastChannel.posted).toEqual([])
      await session.login(...ALICE)
      session.expire()
      const expired = session.generation()
      FakeBroadcastChannel.posted = []
      session.expire()
      expect(session.generation()).toBe(expired)
      expect(FakeBroadcastChannel.posted).toEqual([])
    })
  })

  describe('forgetLocal', () => {
    it('ends the session here without a request, an announcement or a storage write', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const before = await persisted()
      const requests = []
      server.events.on('request:start', ({ request }) => requests.push(request))
      FakeBroadcastChannel.posted = []
      session.lastError = { kind: 'network', message: 'offline' }
      session.forgetLocal()
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
      expect(session.access).toBeNull()
      expect(session.csrfToken).toBeNull()
      expect(session.lastError).toBeNull()
      expect(await persisted()).toEqual(before)
      expect(requests).toEqual([])
      expect(FakeBroadcastChannel.posted).toEqual([])
    })

    it('drops an account answer that was in flight', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const revalidating = session.revalidate()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      session.forgetLocal()
      held.release()
      await revalidating
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
    })
  })

  describe('refreshCsrf', () => {
    it('fetches the account and returns the new token', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      rhizome.state.session.csrf_token = 'fresh'
      rhizome.state.accounts[0].access.stake = false
      expect(await session.refreshCsrf()).toBe('fresh')
      expect(session.csrfToken).toBe('fresh')
      expect(session.canStake).toBe(false)
    })

    it('expires and returns null when the session is gone', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      rhizome.state.session = null
      expect(await session.refreshCsrf()).toBeNull()
      expect(session.status).toBe('anonymous')
      expect(session.csrfToken).toBeNull()
    })

    it('shares one request between concurrent callers', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const seen = vi.fn()
      server.events.on('request:start', seen)
      const [a, b] = await Promise.all([session.refreshCsrf(), session.refreshCsrf()])
      expect(a).toBe(b)
      expect(seen).toHaveBeenCalledTimes(1)
      await session.refreshCsrf()
      expect(seen).toHaveBeenCalledTimes(2)
    })

    it('expires and returns null on an auth error', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      failWith('GET /api/account', 401, 'authentication required')
      expect(await session.refreshCsrf()).toBeNull()
      expect(session.status).toBe('anonymous')
      expect(session.csrfToken).toBeNull()
    })

    it('returns null and applies the new account when another speaker signed in', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const init = session.init()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      const reader = rhizome.signIn('reader')
      expect(await session.refreshCsrf()).toBeNull()
      expect(session.status).toBe('authenticated')
      expect(session.displayName).toBe('Reader')
      expect(session.csrfToken).toBe(reader.csrf_token)
      expect(await getKV().get(KEYS.account)).toEqual({ account: reader.account, speaker: reader.speaker })
      // The bump drops the answer of the init started under alice.
      held.release()
      await init
      expect(session.displayName).toBe('Reader')
    })

    it('returns null without a request for a write started in an earlier generation', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const stale = session.generation()
      await session.login('reader', 'fictional reader password')
      const seen = vi.fn()
      server.events.on('request:start', seen)
      expect(await session.refreshCsrf(stale)).toBeNull()
      expect(seen).not.toHaveBeenCalled()
      expect(session.displayName).toBe('Reader')
      rhizome.state.session.csrf_token = 'reader-fresh'
      expect(await session.refreshCsrf(session.generation())).toBe('reader-fresh')
      expect(seen).toHaveBeenCalledTimes(1)
    })

    it('rethrows other errors and keeps the session', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      offline('GET /api/account')
      await expect(session.refreshCsrf()).rejects.toMatchObject({ kind: 'network' })
      expect(session.status).toBe('authenticated')
    })
  })

  describe('setNode', () => {
    function bexWithBackground (reply) {
      vi.stubEnv('MODE', 'bex')
      const fake = installWebExt()
      fake.runtime.onMessage.addListener(async (message) => reply(message))
      return fake
    }

    it('saves the node, clears the session and resets the client', async () => {
      const fake = bexWithBackground((message) =>
        message.type === 'node.set'
          ? { ok: true, granted: false }
          : { ok: true, res: { status: 200, data: rhizome.signIn('alice') } })
      const session = useSessionStore()
      await session.login(...ALICE)
      const client = useRhizome()
      expect(await session.setNode('Node.Example/path')).toEqual({ granted: false })
      expect(fake.runtime.sendMessage).toHaveBeenCalledWith({ type: 'node.set', nodeUrl: 'Node.Example/path' })
      expect(session.nodeUrl).toBe('https://node.example')
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
      expect(session.access).toBeNull()
      expect(session.csrfToken).toBeNull()
      expect(useRhizome()).not.toBe(client)
      expect(fake.permissions.request).not.toHaveBeenCalled()
    })

    it('makes the next init ask the new node', async () => {
      const fake = bexWithBackground((message) =>
        message.type === 'node.set'
          ? { ok: true, granted: true }
          : { ok: true, res: { status: 200, data: { authenticated: false } } })
      fake.state.storage[KEYS.nodeUrl] = NODE
      const session = useSessionStore()
      await session.init()
      await session.setNode('https://other.test')
      fake.state.storage[KEYS.nodeUrl] = 'https://other.test'
      await session.init()
      const relayed = fake.runtime.sendMessage.mock.calls.filter(([m]) => m.type === 'rhizome')
      expect(relayed).toHaveLength(2)
      expect(session.nodeUrl).toBe('https://other.test')
    })

    it('uses chrome when there is no browser global', async () => {
      const fake = bexWithBackground(() => ({ ok: true, granted: true }))
      delete globalThis.browser
      expect(await useSessionStore().setNode('https://node.example')).toEqual({ granted: true })
      expect(fake.runtime.sendMessage).toHaveBeenCalledTimes(1)
    })

    it('throws the background error', async () => {
      bexWithBackground(() => ({ ok: false, error: { kind: 'validation', message: 'Must be a valid http:// or https:// address' } }))
      const session = useSessionStore()
      const err = await session.setNode('ftp://x').catch((e) => e)
      expect(err).toBeInstanceOf(RhizomeError)
      expect(err).toMatchObject({ kind: 'validation', message: 'Must be a valid http:// or https:// address' })
      expect(session.nodeUrl).toBeNull()
    })
  })

  describe('nodeStatus', () => {
    function bexWithStatus (reply) {
      vi.stubEnv('MODE', 'bex')
      const fake = installWebExt()
      fake.runtime.onMessage.addListener(async (message) =>
        message.type === 'node.status'
          ? reply
          : { ok: true, res: { status: 200, data: rhizome.signIn('alice') } })
      return fake
    }

    it('returns the background reply and syncs only nodeUrl', async () => {
      const fake = bexWithStatus({ nodeUrl: NODE, granted: true })
      const session = useSessionStore()
      await session.login(...ALICE)
      const before = { account: session.account, status: session.status, csrfToken: session.csrfToken }
      expect(await session.nodeStatus()).toEqual({ nodeUrl: NODE, granted: true })
      expect(fake.runtime.sendMessage).toHaveBeenCalledWith({ type: 'node.status' })
      expect(session.nodeUrl).toBe(NODE)
      expect({ account: session.account, status: session.status, csrfToken: session.csrfToken }).toEqual(before)
      expect(fake.permissions.request).not.toHaveBeenCalled()
    })

    it('syncs a missing node as null', async () => {
      bexWithStatus({ nodeUrl: null, granted: false })
      const session = useSessionStore()
      expect(await session.nodeStatus()).toEqual({ nodeUrl: null, granted: false })
      expect(session.nodeUrl).toBeNull()
    })

    it('uses chrome when there is no browser global', async () => {
      const fake = bexWithStatus({ nodeUrl: null, granted: false })
      delete globalThis.browser
      await useSessionStore().nodeStatus()
      expect(fake.runtime.sendMessage).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps the draft through an auth error, expiry and login (Review Focus 1)', async () => {
    const draft = { thought: 'Half-written claim', tier: 'local' }
    const session = useSessionStore()
    await session.login(...ALICE)
    await getKV().set(KEYS.draft, draft)

    rhizome.state.session = null
    const err = await useRhizome().stake({ thought: 'Half-written claim', tier: 'local' }).catch((e) => e)
    expect(err.kind).toBe('auth')
    session.expire()
    await session.login(...ALICE)

    expect(session.status).toBe('authenticated')
    expect(await getKV().get(KEYS.draft)).toEqual(draft)
  })

  describe('revalidate', () => {
    it('asks the node again after init settled and applies another speaker', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      await session.init()
      const reader = rhizome.signIn('reader')
      await session.revalidate()
      expect(session.status).toBe('authenticated')
      expect(session.displayName).toBe('Reader')
      expect(session.csrfToken).toBe(reader.csrf_token)
      expect(await getKV().get(KEYS.account)).toEqual({ account: reader.account, speaker: reader.speaker })
    })

    it('ends the session when the node no longer knows it', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      rhizome.state.session = null
      await session.revalidate()
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
    })

    it('keeps an established session when the node cannot be reached', async () => {
      const session = useSessionStore()
      const payload = await session.login(...ALICE)
      offline('GET /api/account')
      await session.revalidate()
      expect(session.status).toBe('authenticated')
      expect(session.csrfToken).toBe(payload.csrf_token)
      expect(session.lastError).toMatchObject({ kind: 'network', message: expect.any(String) })
      server.resetHandlers()
      rhizome.signIn('reader')
      await session.init()
      expect(session.displayName).toBe('Reader')
      expect(session.lastError).toBeNull()
    })

    it('coalesces calls made while one is out into one trailing run', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const calls = []
      server.events.on('request:start', ({ request }) => {
        if (new URL(request.url).pathname === '/api/account') calls.push(request)
      })
      const first = session.revalidate()
      const second = session.revalidate()
      const third = session.revalidate()
      await third
      expect(calls).toHaveLength(2)
      await Promise.all([first, second])
      await session.revalidate()
      expect(calls).toHaveLength(3)
    })

    it('runs a trailing revalidation after the answer to the first', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const first = session.revalidate()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      server.resetHandlers()
      rhizome.signIn('reader')
      session.revalidate()
      held.release()
      await first
      expect(session.displayName).toBe('Reader')
    })

    it('never lets an older answer overwrite a newer one, and waits for the newer', async () => {
      const session = useSessionStore()
      const held = holdAccount(await useRhizome().account())
      const first = session.init()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      rhizome.signIn('reader')
      const second = session.revalidate()
      let firstDone = false
      first.then(() => { firstDone = true })
      held.release()
      await second
      await first
      expect(firstDone).toBe(true)
      expect(session.displayName).toBe('Reader')
    })

    it('makes a refresh in flight return null once it applies another speaker', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      rhizome.signIn('reader')
      const held = holdAccount(await useRhizome().account())
      const refresh = session.refreshCsrf()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      await session.revalidate()
      expect(session.displayName).toBe('Reader')
      held.release()
      expect(await refresh).toBeNull()
    })
  })

  describe('announcing changes to other tabs', () => {
    const announced = () => FakeBroadcastChannel.posted.filter((p) => p.name === 'jot-session' && p.data?.type === 'session.changed').length

    it('announces login, logout and expire, but not init, refresh or revalidate', async () => {
      const session = useSessionStore()
      rhizome.signIn('alice')
      await session.init()
      await session.refreshCsrf()
      await session.revalidate()
      expect(announced()).toBe(0)
      await session.logout()
      expect(announced()).toBe(1)
      expect(FakeBroadcastChannel.posted.filter((p) => p.name === 'jot-session').at(-1).data).toEqual({ type: 'session.changed', reason: 'logout', speakerId: 'spk-alice' })
      await session.login(...ALICE)
      expect(announced()).toBe(2)
      session.expire()
      expect(announced()).toBe(3)
    })

    it('announces nothing in bex mode', async () => {
      vi.stubEnv('MODE', 'bex')
      const fake = installWebExt()
      fake.runtime.onMessage.addListener(async () => ({ ok: true, res: { status: 200, data: rhizome.signIn('alice') } }))
      const session = useSessionStore()
      await session.login(...ALICE)
      session.expire()
      expect(announced()).toBe(0)
    })
  })

  describe('late account answers', () => {
    it('drops a refresh answered after logout', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const refresh = session.refreshCsrf()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      await session.logout()
      held.release()
      expect(await refresh).toBeNull()
      expect(session.status).toBe('anonymous')
      expect(session.csrfToken).toBeNull()
      expect(session.account).toBeNull()
      expect(await getKV().get(KEYS.account)).toBeUndefined()
    })

    it('never hands a superseded refresh the next session\'s token', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const stale = session.refreshCsrf()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      await session.logout()
      const reader = await session.login('reader', 'fictional reader password')
      held.release()
      expect(await stale).toBeNull()
      expect(session.status).toBe('authenticated')
      expect(session.displayName).toBe('Reader')
      expect(session.csrfToken).toBe(reader.csrf_token)
      expect(await getKV().get(KEYS.account)).toEqual({ account: reader.account, speaker: reader.speaker })
    })

    it('starts a fresh refresh for the new session instead of sharing the stale one', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const seen = vi.fn()
      server.events.on('request:start', ({ request }) => {
        if (new URL(request.url).pathname === '/api/account') seen()
      })
      const stale = session.refreshCsrf()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      await session.logout()
      await session.login('reader', 'fictional reader password')
      rhizome.state.session.csrf_token = 'reader-fresh'
      const fresh = session.refreshCsrf()
      expect(fresh).not.toBe(stale)
      expect(await fresh).toBe('reader-fresh')
      expect(seen).toHaveBeenCalledTimes(2)
      held.release()
      expect(await stale).toBeNull()
      expect(session.csrfToken).toBe('reader-fresh')
    })

    it('never hands the next session\'s token to a refresh superseded while saving', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const kv = getKV()
      const realSet = kv.set.bind(kv)
      let releaseSet = null
      vi.spyOn(kv, 'set').mockImplementation((key, value) => {
        if (releaseSet || value?.account?.login_name !== 'alice') return realSet(key, value)
        return new Promise((resolve) => {
          releaseSet = () => realSet(key, value).then(resolve)
        })
      })
      const refresh = session.refreshCsrf()
      await vi.waitFor(() => expect(releaseSet).toBeTypeOf('function'))
      await session.logout()
      const reader = await session.login('reader', 'fictional reader password')
      releaseSet()
      expect(await refresh).toBeNull()
      expect(session.status).toBe('authenticated')
      expect(session.displayName).toBe('Reader')
      expect(session.csrfToken).toBe(reader.csrf_token)
      expect(await getKV().get(KEYS.account)).toEqual({ account: reader.account, speaker: reader.speaker })
    })

    it('rewrites the newer session when an older save lands last', async () => {
      const session = useSessionStore()
      const kv = getKV()
      const realSet = kv.set.bind(kv)
      let releaseSet = null
      vi.spyOn(kv, 'set').mockImplementation((key, value) => {
        if (releaseSet) return realSet(key, value)
        return new Promise((resolve) => {
          releaseSet = () => realSet(key, value).then(resolve)
        })
      })
      const alice = session.login(...ALICE)
      await vi.waitFor(() => expect(releaseSet).toBeTypeOf('function'))
      await session.logout()
      releaseSet()
      await alice
      expect(session.status).toBe('anonymous')
      expect(await getKV().get(KEYS.account)).toBeUndefined()
    })

    it('drops a superseded refresh that fails', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(new Error('dropped'))
      const stale = session.refreshCsrf()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      session.expire()
      held.release()
      expect(await stale).toBeNull()
      expect(session.status).toBe('anonymous')
    })

    it('drops a refresh answered after expire', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      const held = holdAccount(await useRhizome().account())
      const refresh = session.refreshCsrf()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      session.expire()
      held.release()
      expect(await refresh).toBeNull()
      expect(session.status).toBe('anonymous')
      expect(session.csrfToken).toBeNull()
    })

    it('drops an init answered after setNode', async () => {
      vi.stubEnv('MODE', 'bex')
      const fake = installWebExt()
      fake.state.storage[KEYS.nodeUrl] = NODE
      let release
      fake.runtime.onMessage.addListener((message) => {
        if (message.type === 'node.set') return Promise.resolve({ ok: true, granted: false })
        return new Promise((resolve) => {
          release = () => resolve({ ok: true, res: { status: 200, data: rhizome.signIn('alice') } })
        })
      })
      const session = useSessionStore()
      const init = session.init()
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      await session.setNode('https://other.test')
      release()
      await init
      expect(session.nodeUrl).toBe('https://other.test')
      expect(session.status).toBe('anonymous')
      expect(session.account).toBeNull()
      expect(session.csrfToken).toBeNull()
      expect(fake.state.storage[KEYS.account]).toBeUndefined()
    })

    it('drops an init answered after login, keeping the login', async () => {
      const session = useSessionStore()
      const held = holdAccount({ authenticated: false })
      const init = session.init()
      await vi.waitFor(() => expect(held.pending()).toBe(true))
      await session.login(...ALICE)
      held.release()
      await init
      expect(session.status).toBe('authenticated')
      expect(session.displayName).toBe('Alice')
    })
  })

  describe('storage failures', () => {
    it('ends init anonymous with a server lastError when reading fails, and can retry', async () => {
      const kv = getKV()
      const get = vi.spyOn(kv, 'get').mockRejectedValueOnce(new Error('IndexedDB is broken'))
      const session = useSessionStore()
      await expect(session.init()).resolves.toBeUndefined()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toEqual({ kind: 'server', message: 'IndexedDB is broken' })
      rhizome.signIn('alice')
      await session.init()
      expect(get).toHaveBeenCalledTimes(2)
      expect(session.status).toBe('authenticated')
      expect(session.lastError).toBeNull()
    })

    it('keeps an established session with a server lastError when a revalidation cannot read storage', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      vi.spyOn(getKV(), 'get').mockRejectedValueOnce(new Error('IndexedDB is broken'))
      await session.revalidate()
      expect(session.status).toBe('authenticated')
      expect(session.lastError).toEqual({ kind: 'server', message: 'IndexedDB is broken' })
    })

    it('logs in when saving the display account fails', async () => {
      vi.spyOn(getKV(), 'set').mockRejectedValue(new Error('quota'))
      const session = useSessionStore()
      await expect(session.login(...ALICE)).resolves.toMatchObject({ authenticated: true })
      expect(session.status).toBe('authenticated')
    })

    it('logs out when removing the display account fails', async () => {
      const session = useSessionStore()
      await session.login(...ALICE)
      vi.spyOn(getKV(), 'remove').mockRejectedValue(new Error('quota'))
      await expect(session.logout()).resolves.toBeUndefined()
      expect(session.status).toBe('anonymous')
      expect(session.lastError).toBeNull()
    })
  })
})

describe('authority and private processing', () => {
  it('takes no authority or private processing from a node that does not say them', async () => {
    const older = { ...rhizome.signIn('alice') }
    delete older.authority
    delete older.private_processing
    server.use(http.get(NODE + '/api/account', () => HttpResponse.json(older)))
    const session = useSessionStore()
    await session.init()
    expect(session.status).toBe('authenticated')
    expect(session.isAdmin).toBe(false)
    expect(session.privateProcessing).toBeNull()
  })

  it('saves whether outside models may process private thoughts', async () => {
    const session = useSessionStore()
    await session.login(...ALICE)
    expect(session.privateProcessing).toEqual({ eligible: true, allow_external: false })
    await session.setPrivateProcessing(true)
    expect(session.privateProcessing).toEqual({ eligible: true, allow_external: true })
  })

  it('knows nothing of private processing when the node answers without it', async () => {
    const session = useSessionStore()
    await session.login(...ALICE)
    server.use(http.put(NODE + '/api/account/private-processing', () => HttpResponse.json({ ok: true })))
    await session.setPrivateProcessing(true)
    expect(session.privateProcessing).toBeNull()
  })

  it('drops an answer that arrives after the session ended', async () => {
    const session = useSessionStore()
    await session.login(...ALICE)
    const saving = session.setPrivateProcessing(true)
    session.forgetLocal()
    await saving
    expect(session.privateProcessing).toBeNull()
  })
})

/**
 * Holds the next `GET /api/account` until `release()`, then answers `body`
 * (or fails like a dropped connection when `body` is an Error). Later
 * requests reach the fake node.
 */
function holdAccount (body) {
  let release = null
  server.use(http.get(NODE + '/api/account', () => {
    if (release) return undefined
    return new Promise((resolve) => {
      release = () => resolve(body instanceof Error ? HttpResponse.error() : HttpResponse.json(body))
    })
  }))
  return {
    pending: () => release !== null,
    release: () => release()
  }
}

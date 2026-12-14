import { describe, expect, it } from 'vitest'
import { NODE, server } from './msw/server.js'
import { rhizome } from './msw/handlers.js'
import { installWebExt } from './fakes/webext.js'

describe('test harness', () => {
  it('serves the fake Rhizome node, logged out by default', async () => {
    const res = await fetch(NODE + '/api/account')
    expect(await res.json()).toEqual({ authenticated: false })
  })

  it('fakes storage.local in memory', async () => {
    const fake = installWebExt()
    await fake.storage.local.set({ a: 1 })
    expect(await fake.storage.local.get('a')).toEqual({ a: 1 })
    expect(globalThis.chrome).toBe(fake)
    expect(globalThis.browser).toBe(fake)
    expect(fake.state.storage).toEqual({ a: 1 })
  })

  it('reports storage.local changes like a browser', async () => {
    const fake = installWebExt()
    const seen = []
    fake.storage.onChanged.addListener((changes, area) => seen.push([changes, area]))
    await fake.storage.local.set({ a: 1 })
    await fake.storage.local.set({ a: 2 })
    await fake.storage.local.remove(['a', 'missing'])
    await fake.storage.local.remove('missing')
    await fake.storage.local.set({ b: 1, c: 2 })
    await fake.storage.local.clear()
    await fake.storage.local.clear()
    expect(seen).toEqual([
      [{ a: { oldValue: undefined, newValue: 1 } }, 'local'],
      [{ a: { oldValue: 1, newValue: 2 } }, 'local'],
      [{ a: { oldValue: 2 } }, 'local'],
      [{ b: { oldValue: undefined, newValue: 1 }, c: { oldValue: undefined, newValue: 2 } }, 'local'],
      [{ b: { oldValue: 1 }, c: { oldValue: 2 } }, 'local']
    ])
  })

  it('starts each test with a fresh web extension fake', () => {
    expect(globalThis.chrome).toBeUndefined()
  })

  it('logs in, requires CSRF on writes and rejects multi-claim stakes', async () => {
    const post = (path, json, csrf) => fetch(NODE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-Rhizome-CSRF': csrf } : {}) },
      body: JSON.stringify(json)
    })

    expect((await post('/api/fourthought/stake', { thought: 'One.' })).status).toBe(401)

    const bad = await post('/api/account/login', { login_name: 'alice', password: 'nope' })
    expect(bad.status).toBe(401)
    expect(await bad.json()).toEqual({ error: 'invalid login name or password' })

    const login = await (await post('/api/account/login', { login_name: 'alice', password: 'correct horse battery' })).json()
    expect(login).toMatchObject({ authenticated: true, speaker: { display_name: 'Alice' }, access: { stake: true } })
    expect(login).not.toHaveProperty('session_token')
    expect((await (await fetch(NODE + '/api/account')).json()).csrf_token).toBe(login.csrf_token)

    const noCsrf = await post('/api/fourthought/stake', { thought: 'One claim.' })
    expect(noCsrf.status).toBe(403)
    expect(await noCsrf.json()).toEqual({ error: 'invalid CSRF token' })

    const two = await post('/api/fourthought/stake', { thought: 'One claim. Another claim.' }, login.csrf_token)
    expect(two.status).toBe(400)
    expect(await two.json()).toEqual({
      error: 'Please split this into separate stakes. Each stake should contain one ' +
        'sentence that makes one claim. A connection between things can be one claim.'
    })

    const abbreviated = await post('/api/fourthought/stake', { thought: 'Dr. Smith agrees with e.g. this' }, login.csrf_token)
    expect(abbreviated.status).toBe(200)

    const badType = await post('/api/fourthought/stake', { thought: 'One claim.', type: 'rant' }, login.csrf_token)
    expect(badType.status).toBe(400)
    expect(await badType.json()).toEqual({ error: "type must be one of ['prediction', 'question', 'reflection', 'statement']" })

    const badTier = await post('/api/fourthought/stake', { thought: 'One claim.', tier: 'secret' }, login.csrf_token)
    expect(badTier.status).toBe(400)
    expect(await badTier.json()).toEqual({ error: "tier must be one of ['global', 'local', 'private']" })

    const staked = await (await post('/api/fourthought/stake', { thought: 'One claim.', tier: 'local', reply_to: '1' }, login.csrf_token)).json()
    expect(staked.reply_to).toBe(1)
    expect(rhizome.state.entries.at(-1)).toEqual(staked)

    await post('/api/fourthought/vote', { id: staked.id, verity: 1, valence: 1 }, login.csrf_token)
    expect(await (await fetch(`${NODE}/api/fourthought/votes?id=${staked.id}`)).json()).toMatchObject({
      original: { verity: 0.5, valence: 0 },
      aggregate: { verity: 1, valence: 1, count: 1 },
      iris: null
    })
  })

  it('resets the fake node between tests', () => {
    expect(rhizome.state.session).toBeNull()
  })

  it('serves list, thread, suggest and distill in Rhizome shapes', async () => {
    const list = await (await fetch(NODE + '/api/fourthought/list?limit=2')).json()
    expect(Object.keys(list).sort()).toEqual(['count', 'entries', 'next_cursor', 'total'])
    expect(list.count).toBe(2)

    const thread = await (await fetch(NODE + '/api/fourthought/thread?id=2')).json()
    expect(thread.root.id).toBe(1)
    expect(thread.focus_id).toBe(2)
    expect(thread.nodes.map((n) => n.id)).toEqual([1, 2])

    const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const suggestion = await (await fetch(NODE + '/api/fourthought/suggest', json({ thought: 'A claim.', tier: 'local' }))).json()
    expect(Object.keys(suggestion).sort()).toEqual(['domain', 'iris_assessment_receipt', 'type', 'type_reason', 'valence', 'verity'])

    const distilled = await (await fetch(NODE + '/api/fourthought/distill', json({ text: 'One. Two?', tier: 'local' }))).json()
    expect(distilled.thoughts.map((t) => t.thought)).toEqual(['One.', 'Two?'])

    const badProvided = await fetch(NODE + '/api/fourthought/suggest', json({ thought: 'A claim.', tier: 'local', provided_type: 'rant' }))
    expect(badProvided.status).toBe(400)
    expect(await badProvided.json()).toEqual({ error: 'invalid provided thought type' })
  })

  it('pages the list by id cursor', async () => {
    const page = await (await fetch(NODE + '/api/fourthought/list?limit=2&cursor=3')).json()
    expect(page.entries.map((e) => e.id)).toEqual([2, 1])
    rhizome.state.entries = rhizome.state.entries.filter((e) => e.id !== 2)
    const unknown = await (await fetch(NODE + '/api/fourthought/list?cursor=2')).json()
    expect(unknown.entries.map((e) => e.id)).toEqual([1])
  })

  it('rejects signIn for an unknown seed account', () => {
    expect(() => rhizome.signIn('nobody')).toThrow('no seed account nobody')
    expect(rhizome.signIn('alice').csrf_token).toBe(rhizome.state.session.csrf_token)
  })

  it('rejects sendMessage like a browser', async () => {
    const fake = installWebExt()
    await expect(fake.runtime.sendMessage({})).rejects.toThrow('Could not establish connection. Receiving end does not exist.')
    fake.runtime.onMessage.addListener(() => Promise.reject(new Error('boom')))
    await expect(fake.runtime.sendMessage({})).rejects.toThrow('boom')
  })

  it('accepts per-test overrides', async () => {
    server.use(...rhizome({ 'GET /api/account': () => Response.json({ authenticated: false, overridden: true }) }))
    expect(await (await fetch(NODE + '/api/account')).json()).toEqual({ authenticated: false, overridden: true })
  })
})

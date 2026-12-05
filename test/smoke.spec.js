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
    expect(await two.json()).toEqual({ error: 'Stake one claim at a time' })

    const staked = await (await post('/api/fourthought/stake', { thought: 'One claim.', tier: 'local' }, login.csrf_token)).json()
    expect(rhizome.state.entries.at(-1)).toEqual(staked)

    await post('/api/fourthought/vote', { id: staked.id, verity: 1, valence: 1 }, login.csrf_token)
    expect(await (await fetch(`${NODE}/api/fourthought/votes?id=${staked.id}`)).json()).toEqual({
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
  })

  it('accepts per-test overrides', async () => {
    server.use(...rhizome({ 'GET /api/account': () => Response.json({ authenticated: false, overridden: true }) }))
    expect(await (await fetch(NODE + '/api/account')).json()).toEqual({ authenticated: false, overridden: true })
  })
})

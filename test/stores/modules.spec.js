import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useModulesStore } from 'src/stores/modules.js'
import { useRequester } from 'src/services/rhizome/index.js'
import { resetOnSessionChange } from 'src/stores/reset-on-session.js'

const PROBE = `${NODE}/apps/self-health/api/account`
const answer = (body, init) => {
  const asked = vi.fn(() => (typeof body === 'function' ? body() : HttpResponse.json(body, init)))
  server.use(http.get(PROBE, asked))
  return asked
}

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function signedIn (login = 'alice') {
  rhizome.signIn(login)
  await useSessionStore().init()
  return useModulesStore()
}

describe('useModulesStore', () => {
  it('offers a module whose server knows the signed-in account, asking once', async () => {
    const asked = answer({ authenticated: true, account: { account_id: 'acct-alice' } })
    const modules = await signedIn()
    expect(modules.has('health')).toBe(false)
    expect(await modules.supports('health')).toBe(true)
    await modules.load()
    expect(modules.has('health')).toBe(true)
    expect(modules.available.map((m) => m.id)).toEqual(['health'])
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["Jot's own page, from a proxy without the rule", () => new HttpResponse('<!doctype html><title>Jot</title>', { headers: { 'content-type': 'text/html' } })],
    ['a server with other accounts', () => HttpResponse.json({ authenticated: true, account: { account_id: 'acct-else' } })],
    ['a server that does not know the session', () => HttpResponse.json({ authenticated: false })],
    ['no server there', () => new HttpResponse('Not Found', { status: 404 })]
  ])('does not offer it with %s, and does not ask again', async (_name, reply) => {
    const asked = answer(reply)
    const modules = await signedIn()
    expect(await modules.supports('health')).toBe(false)
    expect(await modules.supports('health')).toBe(false)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the network fails', () => HttpResponse.error()],
    ['the server is down', () => new HttpResponse('Bad Gateway', { status: 502 })]
  ])('asks again after %s', async (_name, reply) => {
    answer(reply)
    const modules = await signedIn()
    expect(await modules.supports('health')).toBe(false)
    answer({ authenticated: true, account: { account_id: 'acct-alice' } })
    expect(await modules.supports('health')).toBe(true)
  })

  it('forgets what it knew when the session changes, and an answer still out', async () => {
    let release
    answer(() => new Promise((resolve) => { release = () => resolve(HttpResponse.json({ authenticated: true, account: { account_id: 'acct-alice' } })) }))
    const modules = await signedIn()
    const stop = resetOnSessionChange()
    const loading = modules.load()
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    useSessionStore().expire()
    release()
    await loading
    expect(modules.has('health')).toBe(false)
    stop()
  })

  it('hides a module that turned the account away', async () => {
    answer({ authenticated: true, account: { account_id: 'acct-alice' } })
    const modules = await signedIn()
    await modules.load()
    modules.hide('health')
    expect(modules.has('health')).toBe(false)
    expect(await modules.supports('health')).toBe(false)
  })
})

describe('useRequester', () => {
  it("asks the app under its prefix, with the session's CSRF token, refreshed once when refused", async () => {
    await signedIn()
    const tokens = []
    server.use(http.post(`${NODE}/apps/x/api/y`, ({ request }) => {
      tokens.push(request.headers.get('X-Rhizome-CSRF'))
      return tokens.length === 1 ? HttpResponse.json({ error: 'Invalid CSRF token' }, { status: 403 }) : HttpResponse.json({ ok: true })
    }))
    expect(await useRequester('/apps/x').post('/api/y', { a: 1 })).toEqual({ ok: true })
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).toBe(useSessionStore().csrfToken)
  })

  it("does not end Jot's session on an app's 401, but asks the node about it", async () => {
    await signedIn()
    server.use(http.get(`${NODE}/apps/x/api/y`, () => HttpResponse.json({ error: 'Authentication required' }, { status: 401 })))
    const revalidate = vi.spyOn(useSessionStore(), 'revalidate')
    await expect(useRequester('/apps/x').get('/api/y')).rejects.toMatchObject({ kind: 'forbidden', status: 401 })
    expect(revalidate).toHaveBeenCalledTimes(1)
    expect(useSessionStore().status).toBe('authenticated')
  })
})

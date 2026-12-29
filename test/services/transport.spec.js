import { afterEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { fetchTransport } from 'src/services/rhizome/transport.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('fetchTransport', () => {
  it("sends a file as a form's file, its type left to the browser", async () => {
    let form, type
    server.use(http.post(NODE + '/x', async ({ request }) => {
      type = request.headers.get('content-type')
      form = await request.formData()
      return HttpResponse.json({ ok: true })
    }))
    const file = new File(['Hello'], 'notes.txt', { type: 'text/plain' })
    await fetchTransport(NODE)({ method: 'POST', path: '/x', file, headers: { 'X-Rhizome-CSRF': 't' } })
    expect(type).toMatch(/^multipart\/form-data; boundary=/)
    expect(form.get('file').name).toBe('notes.txt')
    expect(await form.get('file').text()).toBe('Hello')
  })

  it('builds base + path + query, skipping null, undefined and empty values', async () => {
    let seen
    server.use(http.get(NODE + '/x', ({ request }) => {
      seen = request
      return HttpResponse.json({ ok: true })
    }))
    const res = await fetchTransport(NODE)({
      method: 'GET',
      path: '/x',
      query: { a: 1, b: null, c: undefined, d: '', e: 'two words', f: 0, g: false }
    })
    expect(res).toEqual({ status: 200, data: { ok: true } })
    expect(seen.url).toBe(NODE + '/x?a=1&e=two+words&f=0&g=false')
    expect(seen.headers.has('content-type')).toBe(false)
  })

  it('omits the query string when no query value survives', async () => {
    let url
    server.use(http.get(NODE + '/x', ({ request }) => {
      url = request.url
      return HttpResponse.json({})
    }))
    await fetchTransport(NODE)({ method: 'GET', path: '/x', query: { a: null } })
    expect(url).toBe(NODE + '/x')
  })

  it("sends credentials:'include', a JSON body and caller headers", async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    let seen
    server.use(http.post(NODE + '/x', async ({ request }) => {
      seen = {
        headers: {
          'content-type': request.headers.get('content-type'),
          'x-rhizome-csrf': request.headers.get('x-rhizome-csrf')
        },
        body: await request.json()
      }
      return HttpResponse.json({ id: 1 }, { status: 201 })
    }))
    const res = await fetchTransport(NODE)({
      method: 'POST',
      path: '/x',
      body: { thought: 'One claim.' },
      headers: { 'X-Rhizome-CSRF': 'tok' }
    })
    expect(res).toEqual({ status: 201, data: { id: 1 } })
    expect(spy.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(seen.body).toEqual({ thought: 'One claim.' })
    expect(seen.headers).toEqual({ 'content-type': 'application/json', 'x-rhizome-csrf': 'tok' })
  })

  it('has a small write begun as the page is left outlive it', async () => {
    const fetched = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetched)
    const send = (body) => fetchTransport(NODE)({ method: 'POST', path: '/x', body })
    await send({ a: 1 })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await send({ a: 1 })
    await send({ a: 'x'.repeat(10_000) })
    expect(fetched.mock.calls.map(([, init]) => init.keepalive)).toEqual([undefined, true, undefined])
  })

  it('lets caller headers override Content-Type', async () => {
    let type
    server.use(http.post(NODE + '/x', ({ request }) => {
      type = request.headers.get('content-type')
      return HttpResponse.json({})
    }))
    await fetchTransport(NODE)({ method: 'POST', path: '/x', body: {}, headers: { 'Content-Type': 'text/plain' } })
    expect(type).toBe('text/plain')
  })

  it('returns 4xx and 5xx responses without throwing', async () => {
    server.use(
      http.get(NODE + '/a', () => HttpResponse.json({ error: 'invalid CSRF token' }, { status: 403 })),
      http.get(NODE + '/b', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    )
    const t = fetchTransport(NODE)
    expect(await t({ method: 'GET', path: '/a' })).toEqual({ status: 403, data: { error: 'invalid CSRF token' } })
    expect(await t({ method: 'GET', path: '/b' })).toEqual({ status: 500, data: { error: 'boom' } })
  })

  it('parses an empty body as null and a non-JSON body as { raw }', async () => {
    server.use(
      http.get(NODE + '/empty', () => new HttpResponse(null, { status: 204 })),
      http.get(NODE + '/html', () => HttpResponse.text('<h1>Bad Gateway</h1>', { status: 502 }))
    )
    const t = fetchTransport(NODE)
    expect(await t({ method: 'GET', path: '/empty' })).toEqual({ status: 204, data: null })
    expect(await t({ method: 'GET', path: '/html' })).toEqual({ status: 502, data: { raw: '<h1>Bad Gateway</h1>' } })
  })

  it("maps a rejected fetch to kind:'network'", async () => {
    server.use(http.get(NODE + '/x', () => HttpResponse.error()))
    const err = await fetchTransport(NODE)({ method: 'GET', path: '/x' }).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err.kind).toBe('network')
    expect(err.status).toBe(0)
    expect(err.message).toBeTruthy()
    expect(err.data).toBeNull()
  })

  it('throws offline without calling fetch when navigator.onLine is false', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const err = await fetchTransport(NODE)({ method: 'GET', path: '/x' }).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: 'network', message: 'offline', data: { unsent: true } })
    expect(spy).not.toHaveBeenCalled()
  })

  it('still fetches where navigator is undefined', async () => {
    server.use(http.get(NODE + '/x', () => HttpResponse.json({ ok: true })))
    vi.stubGlobal('navigator', undefined)
    expect(await fetchTransport(NODE)({ method: 'GET', path: '/x' })).toEqual({ status: 200, data: { ok: true } })
  })

  it("maps a failed body read to kind:'network'", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      status: 200,
      text: () => Promise.reject(new TypeError('aborted'))
    }))
    const err = await fetchTransport(NODE)({ method: 'GET', path: '/x' }).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: 'network', message: 'aborted' })
  })

  it("maps a non-Error rejection to kind:'network'", async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue('boom'))
    const err = await fetchTransport(NODE)({ method: 'GET', path: '/x' }).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: 'network', message: 'boom' })
  })

  it('accepts a null query', async () => {
    let url
    server.use(http.get(NODE + '/x', ({ request }) => {
      url = request.url
      return HttpResponse.json({})
    }))
    await fetchTransport(NODE)({ method: 'GET', path: '/x', query: null })
    expect(url).toBe(NODE + '/x')
  })

  it('lets a lowercase content-type override the default', async () => {
    let type
    server.use(http.post(NODE + '/x', ({ request }) => {
      type = request.headers.get('content-type')
      return HttpResponse.json({})
    }))
    await fetchTransport(NODE)({ method: 'POST', path: '/x', body: {}, headers: { 'content-type': 'text/plain' } })
    expect(type).toBe('text/plain')
  })

  it('accepts a Headers instance', async () => {
    let seen
    server.use(http.post(NODE + '/x', ({ request }) => {
      seen = { type: request.headers.get('content-type'), csrf: request.headers.get('x-rhizome-csrf') }
      return HttpResponse.json({})
    }))
    await fetchTransport(NODE)({ method: 'POST', path: '/x', body: {}, headers: new Headers({ 'X-Rhizome-CSRF': 'tok' }) })
    expect(seen).toEqual({ type: 'application/json', csrf: 'tok' })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { MAX_BYTES, isTranscript, useChatDocumentsStore } from 'src/stores/chat-documents.js'

beforeEach(() => {
  atNodeOrigin()
  rhizome.state.documents = [{ id: 'd1', name: 'plan.pdf', bytes: 2048, warnings: [] }]
})
afterEach(() => resetApp())

async function loaded () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const store = useChatDocumentsStore()
  await store.load()
  return store
}
const text = (name, words) => new File([words], name, { type: 'text/plain' })
const names = (store) => store.documents.map((d) => d.name)
const refuse = (route, status, error = 'no') => server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

describe('useChatDocumentsStore', () => {
  it('lists what the node has', async () => {
    const store = await loaded()
    expect(store.available).toBe(true)
    expect(names(store)).toEqual(['plan.pdf'])
  })

  it('knows a node without documents from one that could not say', async () => {
    rhizome.state.documents = null
    expect((await loaded()).available).toBe(false)
    useChatDocumentsStore().reset()
    refuse('GET /api/chat/documents', 503)
    await useChatDocumentsStore().load()
    expect(useChatDocumentsStore().available).toBeNull()
  })

  it('takes an answer that lists nothing for a node without them', async () => {
    server.use(...rhizome({ 'GET /api/chat/documents': () => HttpResponse.json({}) }))
    const store = await loaded()
    expect([store.available, store.documents]).toEqual([false, []])
  })

  it('adds files in turn, saying what went wrong with each', async () => {
    const store = await loaded()
    const big = text('big.txt', 'x')
    Object.defineProperty(big, 'size', { value: MAX_BYTES + 1 })
    const added = await store.add([text('a.txt', 'One'), big, text('empty.txt', ''), text('b.txt', 'A scan')])
    expect(added.map((d) => d.name)).toEqual(['a.txt', 'b.txt'])
    expect(names(store)).toEqual(['plan.pdf', 'a.txt', 'b.txt'])
    expect(store.problems).toEqual([
      { name: 'big.txt', message: 'Documents can be 20 MB at most', warning: false },
      { name: 'empty.txt', message: 'Choose a nonempty document no larger than 20 MB', warning: false },
      { name: 'b.txt', message: 'Some pages have no text', warning: true }
    ])
    expect(store.adding).toBe(false)
  })

  it('shows a file added twice once, and copes with an answer without warnings', async () => {
    const store = await loaded()
    await store.add([text('a.txt', 'One')])
    await store.add([text('again.txt', 'One')])
    expect(names(store)).toEqual(['plan.pdf', 'a.txt'])
    server.use(...rhizome({ 'POST /api/chat/documents': () => HttpResponse.json({ document: { id: 'x', name: 'x.txt' } }) }))
    await store.add([text('x.txt', 'X')])
    expect(store.problems).toEqual([])
  })

  it('adds one batch at a time', async () => {
    const store = await loaded()
    const first = store.add([text('a.txt', 'One')])
    expect(await store.add([text('b.txt', 'Two')])).toEqual([])
    await first
    expect(names(store)).toEqual(['plan.pdf', 'a.txt'])
  })

  it('removes one, or all', async () => {
    const store = await loaded()
    await store.add([text('a.txt', 'One')])
    await store.remove('d1')
    expect(names(store)).toEqual(['a.txt'])
    await store.clear()
    expect(store.documents).toEqual([])
    expect(rhizome.state.documents).toEqual([])
    // With none, the node is not asked.
    refuse('DELETE /api/chat/documents', 500)
    await store.clear()
    expect(store.problems).toEqual([])
  })

  it('shows what is there after one removed elsewhere', async () => {
    const store = await loaded()
    rhizome.state.documents = []
    await store.remove('d1')
    expect(store.problems).toEqual([{ name: null, message: 'Document not found', warning: false }])
    expect(store.documents).toEqual([])
  })

  it.each([
    ['reading', 'GET /api/chat/documents', (store) => store.load()],
    ['removing', 'DELETE /api/chat/documents/:id', (store) => store.remove('d1')]
  ])('ends an expired session found while %s', async (_what, route, act) => {
    const store = await loaded()
    refuse(route, 401, 'authentication required')
    await act(store)
    expect(useSessionStore().status).not.toBe('authenticated')
  })

  it.each([
    ['a list', 'GET /api/chat/documents', (s) => s.load(), 200, { documents: [{ id: 'late' }] }],
    ['a refused list', 'GET /api/chat/documents', (s) => s.load(), 404, {}],
    ['a file', 'POST /api/chat/documents', (s) => s.add([text('a.txt', 'One')]), 201, { document: { id: 'late' } }],
    ['a refused file', 'POST /api/chat/documents', (s) => s.add([text('a.txt', 'One')]), 400, { error: 'late' }],
    ['a removal', 'DELETE /api/chat/documents/:id', (s) => s.remove('d1'), 200, {}],
    ['a refused removal', 'DELETE /api/chat/documents/:id', (s) => s.remove('d1'), 400, { error: 'late' }]
  ])('drops %s that comes after a reset', async (_what, route, act, status, body) => {
    const store = await loaded()
    let answer
    server.use(...rhizome({ [route]: () => new Promise((resolve) => { answer = () => resolve(HttpResponse.json(body, { status })) }) }))
    const acting = act(store)
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    store.reset()
    answer()
    await acting
    expect([store.available, store.documents, store.problems, store.adding]).toEqual([null, [], [], false])
  })

  it('tells a transcript by its name', () => {
    expect(isTranscript({ name: 'Transcript-2026-12-22.txt' })).toBe(true)
    expect(isTranscript({ name: 'My Transcript.txt' })).toBe(false)
  })
})

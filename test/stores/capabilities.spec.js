import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

function asked () {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    if (new URL(request.url).pathname === '/api/fourthought/capabilities') seen.push(request.url)
  })
  return seen
}

describe('useCapabilitiesStore', () => {
  it("reads the node's features once", async () => {
    rhizome.state.features = ['vote_voters', 'run_cancel']
    const requests = asked()
    const caps = useCapabilitiesStore()
    expect(caps.has('vote_voters')).toBe(false)
    expect(await caps.supports('vote_voters')).toBe(true)
    expect(await caps.supports('export_scope')).toBe(false)
    expect(caps.has('run_cancel')).toBe(true)
    expect(requests).toHaveLength(1)
  })

  it('offers nothing extra on a node without the endpoint, and does not ask again', async () => {
    const requests = asked()
    const caps = useCapabilitiesStore()
    expect(await caps.supports('vote_voters')).toBe(false)
    expect(await caps.supports('references_batch')).toBe(false)
    expect(requests).toHaveLength(1)
  })

  it('asks again after a failed read, and after reset', async () => {
    server.use(http.get(`${NODE}/api/fourthought/capabilities`, () => HttpResponse.json({ error: 'boom' }, { status: 500 }), { once: true }))
    rhizome.state.features = ['thread_votes']
    const requests = asked()
    const caps = useCapabilitiesStore()
    expect(await caps.supports('thread_votes')).toBe(false)
    expect(await caps.supports('thread_votes')).toBe(true)
    caps.reset()
    expect(caps.has('thread_votes')).toBe(false)
    await caps.load()
    expect(requests).toHaveLength(3)
  })
  it('offers nothing extra when the answer lists no features', async () => {
    server.use(http.get(`${NODE}/api/fourthought/capabilities`, () => HttpResponse.json({})))
    const caps = useCapabilitiesStore()
    expect([...await caps.load()]).toEqual([])
    expect(caps.features).toEqual(new Set())
  })

  it('keeps nothing from a read that ends after reset', async () => {
    rhizome.state.features = ['vote_voters']
    const caps = useCapabilitiesStore()
    const reading = caps.load()
    caps.reset()
    await reading
    expect(caps.features).toBe(null)
    expect(caps.has('vote_voters')).toBe(false)
  })
  it('shares one read between callers that ask at once', async () => {
    rhizome.state.features = ['vote_voters']
    const requests = asked()
    const caps = useCapabilitiesStore()
    const [a, b] = await Promise.all([caps.supports('vote_voters'), caps.supports('vote_voters')])
    expect([a, b]).toEqual([true, true])
    expect(requests).toHaveLength(1)
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpResponse } from 'msw'
import { flushPromises } from '@vue/test-utils'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { createPinia, setActivePinia } from 'pinia'
import { useFeedPositionStore } from 'src/stores/feed-position.js'
import { useSessionStore } from 'src/stores/session.js'

const T1 = Date.parse('2026-12-01T00:00:00Z')
const T2 = Date.parse('2026-12-02T00:00:00Z')
const iso = (ms) => new Date(ms).toISOString()

beforeEach(async () => {
  atNodeOrigin()
  rhizome.signIn('alice')
  rhizome.state.features = ['feed_position']
})
afterEach(resetApp)

async function store () {
  setActivePinia(createPinia())
  await useSessionStore().init()
  return useFeedPositionStore()
}

describe('the feed position', () => {
  it('is the account\'s, so another device finds it', async () => {
    const phone = await store()
    await phone.load()
    expect([phone.seen, phone.place]).toEqual([null, null])
    await phone.see(T2)
    await phone.leaveAt(T1)
    expect(rhizome.state.feedPositions['spk-alice']).toEqual({ seen: iso(T2), place: iso(T1) })
    const laptop = await store()
    expect(await laptop.load()).toBe(true)
    expect([laptop.seen, laptop.place]).toEqual([T2, T1])
  })

  it('never moves back what was seen, nor past now', async () => {
    const position = await store()
    await position.see(T2)
    expect(position.see(T1)).toBeUndefined()
    expect(position.seen).toBe(T2)
    await position.see(Date.now() + 1e9)
    expect(position.seen).toBeLessThanOrEqual(Date.now())
  })

  it('is unknown when it cannot be read, and sends with the next what failed to send', async () => {
    const position = await store()
    server.use(...rhizome({
      'GET /api/account/feed-position': () => HttpResponse.json({ error: 'no' }, { status: 500 }),
      'PUT /api/account/feed-position': () => HttpResponse.json({ error: 'no' }, { status: 500 })
    }))
    expect(await position.load()).toBe(false)
    await position.see(T2)
    server.resetHandlers()
    await position.leaveAt(T1)
    expect(rhizome.state.feedPositions['spk-alice']).toEqual({ seen: iso(T2), place: iso(T1) })
  })

  it('stays in this browser on a node that does not keep it', async () => {
    rhizome.state.features = null
    const position = await store()
    await position.see(T2)
    await flushPromises()
    expect(rhizome.state.feedPositions).toEqual({})
    const again = await store()
    await again.load()
    expect(again.seen).toBe(T2)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { rhizome } from '../msw/handlers.js'
import { NODE, server } from '../msw/server.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { forgetManifests } from 'src/utils/node-id.js'
import { SPEAKERS_TTL_MS, useMentionableStore } from 'src/stores/mentionable.js'

beforeEach(async () => {
  atNodeOrigin()
  rhizome.state.accessibleSpeakers = {
    nodes: [{ node_id: 'peer-1', name: 'Peer One' }],
    speakers: [
      { source_node_id: 'peer-1', source_id: 'src-carol', username: 'carol', local_username: 'Carol' },
      { source_node_id: 'rhizome:home', source_id: 'spk-bob', username: 'Bob' },
      { source_node_id: 'peer-1', source_id: 'src-carol', username: 'Carol again' },
      { source_node_id: 'peer-1', username: 'no id' },
      { source_node_id: 'peer-1', source_id: 'src-abby', username: 'Abby' }
    ]
  }
  rhizome.signIn('alice')
  await useSessionStore().init()
})
afterEach(() => {
  vi.useRealTimers()
  return resetApp()
})

describe('useMentionableStore', () => {
  it("lists each speaker once, this node's first, then by name", async () => {
    const store = useMentionableStore()
    await store.load()
    expect(store.speakers.map((s) => [s.name, s.local, s.nodeName])).toEqual([
      ['Bob', true, ''],
      ['Abby', false, 'Peer One'],
      ['Carol', false, 'Peer One']
    ])
    expect(store.speakers[2]).toMatchObject({ node_id: 'peer-1', speaker_id: 'src-carol' })
  })

  it("lists an app's author by name alone, keeping the account code where two would read the same", async () => {
    rhizome.state.accessibleSpeakers = {
      nodes: [],
      speakers: [
        { source_node_id: 'rhizome:home', source_id: 'n1', username: 'nurse [aaaaaaaaaaaa]' },
        { source_node_id: 'peer-1', source_id: 'n2', username: 'nurse [bbbbbbbbbbbb]' },
        { source_node_id: 'peer-1', source_id: 'c1', username: 'coach [aaaaaaaaaaaa]' },
        { source_node_id: 'peer-1', source_id: 'c2', username: 'coach [bbbbbbbbbbbb]' }
      ]
    }
    const store = useMentionableStore()
    await store.load()
    expect(store.speakers.map((s) => s.name)).toEqual(['nurse', 'coach [aaaaaaaaaaaa]', 'coach [bbbbbbbbbbbb]', 'nurse'])
  })

  it('matches names that start with the query before names that contain it', async () => {
    const store = useMentionableStore()
    await store.load()
    expect(store.matching('b').map((s) => s.name)).toEqual(['Bob', 'Abby'])
    expect(store.matching('').length).toBe(3)
    expect(store.matching('zz')).toEqual([])
  })

  it('reads the list again only once it is a minute old', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let reads = 0
    server.events.on('request:start', ({ request }) => {
      if (request.url.includes('accessible-speakers')) reads++
    })
    const store = useMentionableStore()
    await Promise.all([store.load(), store.load()])
    await store.load()
    expect(reads).toBe(1)
    vi.setSystemTime(Date.now() + SPEAKERS_TTL_MS + 1)
    await store.load()
    expect(reads).toBe(2)
    server.events.removeAllListeners()
  })
  it('names a peer speaker by its serving node, and by node id where no node is named', async () => {
    rhizome.state.accessibleSpeakers = {
      speakers: [
        { serving_node_id: 'peer-2', source_id: 'src-dan', username: 'Dan' },
        { serving_node_id: 'peer-2', source_id: 'src-nameless' }
      ]
    }
    const store = useMentionableStore()
    await store.load()
    expect(store.speakers).toEqual([
      { key: 'peer-2\nsrc-dan', node_id: 'peer-2', speaker_id: 'src-dan', name: 'Dan', nodeName: 'peer-2', local: false }
    ])
  })

  it('lists no one when the answer holds no speakers', async () => {
    server.use(http.get(`${NODE}/api/fourthought/accessible-speakers`, () => HttpResponse.json({})))
    const store = useMentionableStore()
    await store.load()
    expect(store.loaded).toBe(true)
    expect(store.speakers).toEqual([])
  })

  it("marks no speaker as this node's when the node's id cannot be read", async () => {
    forgetManifests()
    server.use(http.get(`${NODE}/.well-known/rhizome`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })))
    const store = useMentionableStore()
    await store.load()
    expect(store.nodeId).toBe(null)
    expect(store.speakers.find((s) => s.name === 'Bob')).toMatchObject({ local: false, nodeName: 'rhizome:home' })
  })

  it('keeps nothing from a read that ends after a reset, and reads again after it', async () => {
    let reads = 0
    server.events.on('request:start', ({ request }) => {
      if (request.url.includes('accessible-speakers')) reads++
    })
    const store = useMentionableStore()
    const reading = store.load()
    store.reset()
    await reading
    expect(store.loaded).toBe(false)
    expect(store.speakers).toEqual([])
    await store.load()
    expect(store.speakers.map((s) => s.name)).toEqual(['Bob', 'Abby', 'Carol'])
    expect(reads).toBe(2)
  })

  it('matches every speaker when there is no query', async () => {
    const store = useMentionableStore()
    await store.load()
    expect(store.matching(undefined).map((s) => s.name)).toEqual(['Bob', 'Abby', 'Carol'])
  })
})

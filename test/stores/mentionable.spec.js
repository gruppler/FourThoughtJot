import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rhizome } from '../msw/handlers.js'
import { server } from '../msw/server.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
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
})

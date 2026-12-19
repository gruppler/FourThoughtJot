import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { forgetManifests } from 'src/utils/node-id.js'
import { useFeedStore } from 'src/stores/feed.js'
import { memberKey, newGroupId, useSpeakerGroupsStore } from 'src/stores/speaker-groups.js'

beforeEach(async () => {
  atNodeOrigin()
  rhizome.signIn('alice')
  await useSessionStore().init()
})
afterEach(resetApp)

const home = (id) => memberKey('rhizome:home', id)

describe('speaker groups', () => {
  it('makes ids as Rhizome does', () => {
    expect(newGroupId()).toMatch(/^group:[0-9a-f]+-[0-9a-f]+-[0-9a-f]+-[0-9a-f]+$/)
  })

  it('saves, lists and deletes groups on the node', async () => {
    const groups = useSpeakerGroupsStore()
    await groups.load()
    expect(groups.groups).toEqual([])
    await groups.save({ id: 'group:1', name: 'Readers', speakers: [home('spk-reader')] })
    expect(groups.groups).toEqual([{ id: 'group:1', name: 'Readers', speakers: [home('spk-reader')] }])
    await groups.remove('group:1')
    expect(groups.groups).toEqual([])
  })

  it('lists choices with member keys, peers named with their node', async () => {
    const groups = useSpeakerGroupsStore()
    await groups.load()
    await groups.loadChoices()
    expect(groups.choices).toContainEqual({ key: home('spk-reader'), label: '@reader', local: true })
    expect(groups.choices).toContainEqual({ key: 'speaker:peer-1:src-carol', label: '@Carol · Peer One', local: false })
    expect(groups.choices.some((c) => c.label === '@old')).toBe(false)
  })

  it('filters the feed by the group\'s members on this node', async () => {
    rhizome.state.speakerGroups.alice = [{ id: 'group:r', name: 'Readers', speakers: [home('spk-reader'), 'speaker:peer-1:src-carol'] }]
    const feed = useFeedStore()
    await feed.setFilters({ group: 'group:r' })
    expect(feed.entries.length).toBeGreaterThan(0)
    expect(feed.entries.every((e) => e.speaker_id === 'spk-reader')).toBe(true)
  })

  it('lists nothing for a group with no members on this node', async () => {
    rhizome.state.speakerGroups.alice = [{ id: 'group:p', name: 'Peers', speakers: ['speaker:peer-1:src-carol'] }]
    const feed = useFeedStore()
    await feed.setFilters({ group: 'group:p' })
    expect(feed.entries).toEqual([])
    expect(feed.error).toBeNull()
  })
  it('knows the names of the groups, in any case and spacing', async () => {
    rhizome.state.speakerGroups.alice = [{ id: 'group:r', name: ' Readers ', speakers: [home('spk-reader')] }]
    const groups = useSpeakerGroupsStore()
    await groups.load()
    expect(groups.names).toEqual(new Set(['readers']))
  })

  it('lists no groups when the answer holds none', async () => {
    server.use(http.get(`${NODE}/api/account/speaker-groups`, () => HttpResponse.json({})))
    const groups = useSpeakerGroupsStore()
    await groups.load()
    expect(groups.loaded).toBe(true)
    expect(groups.groups).toEqual([])
  })

  it("selects no one when the node's id cannot be read, or for a group that is not there", async () => {
    rhizome.state.speakerGroups.alice = [{ id: 'group:r', name: 'Readers', speakers: [home('spk-reader')] }]
    forgetManifests()
    server.use(http.get(`${NODE}/.well-known/rhizome`, () => HttpResponse.json({ error: 'boom' }, { status: 500 }), { once: true }))
    const groups = useSpeakerGroupsStore()
    await groups.load()
    expect(groups.nodeId).toBe(null)
    expect(groups.selectors('group:r')).toEqual([])
    await groups.load({ force: true })
    expect(groups.selectors('group:r')).toEqual([{ speaker_id: 'spk-reader' }])
    expect(groups.selectors('group:gone')).toEqual([])
  })

  it('keeps nothing from reads that end after a reset', async () => {
    rhizome.state.speakerGroups.alice = [{ id: 'group:r', name: 'Readers', speakers: [home('spk-reader')] }]
    const groups = useSpeakerGroupsStore()
    const loading = groups.load()
    const choosing = groups.loadChoices()
    groups.reset()
    await Promise.all([loading, choosing])
    expect(groups.loaded).toBe(false)
    expect(groups.groups).toEqual([])
    expect(groups.choices).toEqual([])
  })

  it('lets a failed read that ends after a reset not undo the next read', async () => {
    let fail = null
    server.use(http.get(`${NODE}/api/account/speaker-groups`, () => new Promise((resolve) => {
      fail = () => resolve(HttpResponse.json({ error: 'boom' }, { status: 500 }))
    }), { once: true }))
    let reads = 0
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/api/account/speaker-groups') reads++
    })
    const groups = useSpeakerGroupsStore()
    const failing = groups.load()
    await vi.waitFor(() => expect(fail).not.toBe(null))
    groups.reset()
    const next = groups.load()
    await next
    fail()
    await expect(failing).rejects.toMatchObject({ kind: 'server' })
    await groups.load()
    expect(reads).toBe(2)
    expect(groups.loaded).toBe(true)
  })

  it('reads again after a failed read', async () => {
    server.use(http.get(`${NODE}/api/account/speaker-groups`, () => HttpResponse.json({ error: 'boom' }, { status: 500 }), { once: true }))
    const groups = useSpeakerGroupsStore()
    await expect(groups.load()).rejects.toMatchObject({ kind: 'server' })
    await groups.load()
    expect(groups.loaded).toBe(true)
  })

  it('lists each choice once, named by id and node id where nothing better is known', async () => {
    server.use(http.get(`${NODE}/api/account/speaker-groups/choices`, () => HttpResponse.json({
      speakers: [
        { serving_node_id: 'peer-2', source_id: 'src-dan' },
        { serving_node_id: 'peer-2', source_id: 'src-dan', username: 'dan' },
        { source_node_id: 'peer-2' }
      ]
    })))
    const groups = useSpeakerGroupsStore()
    await groups.load()
    await groups.loadChoices()
    expect(groups.choices).toEqual([{ key: 'speaker:peer-2:src-dan', label: '@src-dan · peer-2', local: false }])
  })

  it('offers no choices when the answer holds no speakers', async () => {
    server.use(http.get(`${NODE}/api/account/speaker-groups/choices`, () => HttpResponse.json({})))
    const groups = useSpeakerGroupsStore()
    await groups.loadChoices()
    expect(groups.choices).toEqual([])
  })

  it('keeps its own list when the node answers a save or delete without one', async () => {
    rhizome.state.speakerGroups.alice = [
      { id: 'group:r', name: 'Readers', speakers: [home('spk-reader')] },
      { id: 'group:a', name: 'Alice', speakers: [home('spk-alice')] }
    ]
    const groups = useSpeakerGroupsStore()
    await groups.load()
    server.use(http.post(`${NODE}/api/account/speaker-groups`, () => HttpResponse.json({ ok: true })))
    expect(await groups.save({ id: 'group:r', name: 'Renamed', speakers: [home('spk-reader')] })).toEqual({ id: 'group:r', name: 'Readers', speakers: [home('spk-reader')] })
    await groups.remove('group:r')
    expect(groups.groups.map((g) => g.id)).toEqual(['group:a'])
  })
})

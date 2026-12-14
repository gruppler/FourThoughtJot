import { beforeEach, describe, expect, it } from 'vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { memberKey, newGroupId, useSpeakerGroupsStore } from 'src/stores/speaker-groups.js'

beforeEach(async () => {
  atNodeOrigin()
  rhizome.signIn('alice')
  await useSessionStore().init()
})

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
})

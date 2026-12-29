import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { STALE_MS, useFeedStore } from 'src/stores/feed.js'

const PEER = `${NODE}/api/rhizome/v1/peers/:id/search`
const far = (n, day, more = {}) => ({ stake_id: `s${n}`, origin_node_id: 'peer-1', thought: `Far ${n}`, type: 'statement', tier: 'global', timestamp: `2026-12-${day}T12:00:00`, ...more })
// Pages by peer, then by cursor ('' first): `[entries, next_cursor]`.
let pages, asked, answer

beforeEach(async () => {
  atNodeOrigin()
  pages = {}
  asked = []
  answer = () => {}
  server.use(http.get(PEER, async ({ request, params }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams)
    asked.push([params.id, query])
    await answer(params.id)
    const page = pages[params.id]?.[query.cursor ?? '']
    if (!page) return HttpResponse.json({ error: 'unreachable' }, { status: 502 })
    return HttpResponse.json({ entries: page[0], next_cursor: page[1] ?? null, stale: page[2] ?? false })
  }))
  rhizome.signIn('alice')
  await useSessionStore().init()
  await useCapabilitiesStore().load()
})
afterEach(() => {
  vi.useRealTimers()
  return resetApp()
})

async function open (filters = {}) {
  const feed = useFeedStore()
  feed.loadPeers()
  await feed.setFilters(filters)
  return feed
}

// This node's: 3 (December 3) and 1 (December 1).
describe("everyone's thoughts", () => {
  it('has those of peers in their place, each once', async () => {
    const own = (await useRhizome().list({ roots: 1 })).entries.find((e) => e.id === 1)
    pages = { 'peer-1': { '': [[far(9, '04'), far(8, '02'), { ...far(0, '01'), stake_id: own.stake_id }]] } }
    const feed = await open()
    while (feed.nextCursor) await feed.loadMore()
    expect(feed.ids).toEqual(['s9', 3, 's8', 1])
    expect(feed.byId.s9).toMatchObject({ remote: true, peer_id: 'peer-1', reply_count: 0 })
    expect(asked[0]).toEqual(['peer-1', { roots: '1', include_reply_counts: '1' }])
    expect(feed.missing).toEqual([])
  })

  it('reads on in each list only as far as it is shown', async () => {
    pages = { 'peer-1': { '': [[far(9, '04'), far(8, '02')], 'two'], two: [[far(7, '01', { timestamp: '2026-12-01T11:00:00' })]] } }
    const feed = await open()
    // An older thought of this node waits, as the peer's next may be newer.
    expect(feed.ids).toEqual(['s9', 3, 's8'])
    await feed.loadMore()
    expect(asked[1][1]).toMatchObject({ cursor: 'two' })
    while (feed.nextCursor) await feed.loadMore()
    expect(feed.ids).toEqual(['s9', 3, 's8', 1, 's7'])
  })

  it('names the peers it cannot read, and shows the rest', async () => {
    const feed = await open()
    expect(feed.missing).toEqual(['peer-1'])
    expect(feed.error).toBeNull()
    expect(feed.ids).toEqual([3, 1])
  })

  it('shows without a slow peer, which joins when it answers, before any further page', async () => {
    let release
    answer = () => new Promise((resolve) => { release = resolve })
    pages = { 'peer-1': { '': [[far(9, '04')]] } }
    const feed = await open()
    expect(feed.loading).toBe(false)
    expect(feed.ids).toEqual([3, 1])
    feed.upsert({ id: 50, thought: 'Staked meanwhile.' })
    const more = feed.loadMore()
    release()
    await more
    expect(feed.ids).toEqual([50, 's9', 3, 1])
    expect(feed.nextCursor).toBeNull()
  })

  it('drops a slow peer once the filters change', async () => {
    let release
    answer = () => new Promise((resolve) => { release = resolve })
    pages = { 'peer-1': { '': [[far(9, '04')]] } }
    const feed = await open()
    await feed.setFilters({ source: 'mine' })
    const { ids } = feed
    release()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(feed.ids).toEqual(ids)
  })

  it('looks again after a page the node had kept, which it renews meanwhile', async () => {
    pages = { 'peer-1': { '': [[far(8, '04')], null, true] } }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const feed = await open()
    pages['peer-1'][''] = [[far(9, '05'), far(8, '04')]]
    await vi.advanceTimersByTimeAsync(STALE_MS)
    vi.useRealTimers()
    await vi.waitFor(() => expect(feed.waiting.map((e) => e.id)).toEqual(['s9']))
  })

  it("replaces a peer's thought with this node's copy once there is one", async () => {
    pages = { 'peer-1': { '': [[far(9, '02')]] } }
    const feed = await open()
    const [top] = rhizome.state.entries.filter((e) => e.id === 3)
    rhizome.state.entries.push({ ...top, id: 60, stake_id: 's9', timestamp: '2026-12-09T12:00:00' })
    await feed.checkNew()
    await feed.showNew()
    expect(feed.ids.filter((id) => id === 60 || id === 's9')).toEqual([60])
  })

  it('keeps to the tier asked for, which peers do not, and asks none for private ones', async () => {
    pages = { 'peer-1': { '': [[far(9, '04'), far(8, '03', { tier: 'local' })]] } }
    const feed = await open({ tier: 'local' })
    while (feed.nextCursor) await feed.loadMore()
    expect(feed.ids).toContain('s8')
    expect(feed.ids).not.toContain('s9')
    asked = []
    await feed.setFilters({ tier: 'private' })
    expect(asked).toEqual([])
  })

  it.each([[{ source: 'node' }], [{ source: 'mine' }], [{ speaker: 'spk-reader' }]])('asks no peer with %o', async (filters) => {
    await open(filters)
    expect(asked).toEqual([])
  })

  it("exports peers' thoughts too, however long they take", async () => {
    rhizome.state.features = ['export_scope']
    pages = { 'peer-1': { '': [[far(9, '04')]] } }
    const feed = await open()
    const { entries, complete } = await feed.collect()
    expect(complete).toBe(true)
    expect(entries.map((e) => e.id)).toEqual(['s9', 3, 1])
  })

  it('has a timeline across the nodes that answer', async () => {
    rhizome.state.peers.push({ node_id: 'peer-2' })
    server.use(http.get(`${NODE}/api/rhizome/v1/peers/:id/context`, ({ params }) => params.id === 'peer-1'
      ? HttpResponse.json({ range: { min: '2020-01-01', max: '2020-02-01' } })
      : HttpResponse.json({ error: 'down' }, { status: 502 })))
    const feed = await open()
    await feed.loadRange()
    expect(feed.range).toEqual({ min: '2020-01-01', max: '2026-12-03T12:00:00' })
  })
})

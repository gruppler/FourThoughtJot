import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedReferencesStore } from 'src/stores/feed-references.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

async function signedIn () {
  rhizome.signIn('alice')
  await useSessionStore().init()
  return useFeedReferencesStore()
}

function asked (path) {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === path) seen.push(url)
  })
  return seen
}

describe('useFeedReferencesStore', () => {
  it('reads what the cards cite in one batch, once, and reports the missing', async () => {
    rhizome.state.features = ['references_batch']
    const refs = await signedIn()
    const cited = rhizome.state.entries[0]
    const batches = asked('/api/fourthought/references')
    const cards = [{ id: 'a', references: [cited.id, 999999] }, { id: 'b', references: [cited.id] }]
    expect(refs.of(cards[0])).toEqual([{ id: cited.id, loading: true }, { id: 999999, loading: true }])
    await refs.read(cards)
    await refs.read(cards)
    expect(batches).toHaveLength(1)
    expect(batches[0].searchParams.get('ids')).toBe(`${cited.id},999999`)
    const [found, missing] = refs.of(cards[0])
    expect(found.entry.thought).toBe(cited.thought)
    expect(missing).toMatchObject({ id: 999999, unavailable: true })
  })

  it('shows a reply\'s parent once, as its parent, not again among what it cites', async () => {
    const refs = await signedIn()
    expect(refs.of({ id: 280, reply_to: 217, references: [217, 3] })).toEqual([{ id: 3, loading: true }])
  })

  it('asks one by one where the node has no batch, and starts over for another source', async () => {
    const refs = await signedIn()
    const cited = rhizome.state.entries[0]
    const single = asked('/api/fourthought/reference')
    await refs.read([{ id: 'a', references: [cited.id] }])
    expect(single).toHaveLength(1)
    expect(refs.of({ references: [cited.id] })[0].entry.thought).toBe(cited.thought)
    refs.read([], 'peer-1')
    expect(refs.of({ references: [cited.id] })[0]).toEqual({ id: cited.id, loading: true })
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { MAX_PLACES, forgetPlaces, storePlace, storedPlace } from 'src/utils/places.js'
import { feedScrollBehavior, placeKey } from 'src/composables/feed-scroll.js'
import { forgetThreadPlaces, saveThreadPlace, threadReturn } from 'src/composables/thread-scroll.js'
import { vi } from 'vitest'

const as = (speaker, node = 'https://node.test') => {
  const session = useSessionStore()
  session.account = speaker ? { speaker: { speaker_id: speaker } } : null
  session.nodeUrl = node
}
const PLACE = { ids: ['3', '4'], offset: 12 }

beforeEach(() => {
  setActivePinia(createPinia())
  as('spk-alice')
})
afterEach(() => {
  forgetPlaces()
  forgetThreadPlaces()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('places', () => {
  it('outlast a refresh of the tab, for the same speaker on the same node', () => {
    storePlace('feed', 'k', PLACE)
    // A refresh: new stores, the same tab.
    setActivePinia(createPinia())
    as('spk-alice')
    expect(storedPlace('feed', 'k')).toEqual(PLACE)
    expect(storedPlace('thread', 'k')).toBeNull()
    storePlace('feed', 'k', null)
    expect(storedPlace('feed', 'k')).toBeNull()
  })

  it('are never read by another account or for another node, nor while signed out', () => {
    storePlace('feed', 'k', PLACE)
    as('spk-bob')
    expect(storedPlace('feed', 'k')).toBeNull()
    as('spk-alice', 'https://other.test')
    expect(storedPlace('feed', 'k')).toBeNull()
    as(null)
    storePlace('feed', 'j', PLACE)
    expect(storedPlace('feed', 'j')).toBeNull()
    as('spk-alice')
    expect(storedPlace('feed', 'k')).toEqual(PLACE)
    forgetPlaces()
    expect(storedPlace('feed', 'k')).toBeNull()
  })

  it(`keep the ${MAX_PLACES} saved last`, () => {
    for (let i = 0; i <= MAX_PLACES; i++) storePlace('thread', `/t/${i}`, PLACE)
    expect(storedPlace('thread', '/t/0')).toBeNull()
    expect(storedPlace('thread', '/t/1')).toEqual(PLACE)
    expect(storedPlace('thread', `/t/${MAX_PLACES}`)).toEqual(PLACE)
  })

  it('send Back after a refresh to the feed\'s place, which the feed then restores', () => {
    storePlace('feed', placeKey({}), PLACE)
    expect(useFeedStore().anchors).toEqual({})
    const behavior = feedScrollBehavior(['/'])
    expect(behavior({ path: '/', query: {} }, { path: '/t/3', query: {} }, { left: 0, top: 900 })).toBe(false)
  })

  it('bring Back after a refresh to a thread\'s place', async () => {
    vi.stubGlobal('scrollY', 330)
    document.body.innerHTML = '<div data-test="thread-bar"></div>' + ['1', '2', '3', '4'].map((id) => `<div data-node-id="${id}"></div>`).join('')
    const nodes = () => document.querySelectorAll('[data-node-id]')
    const lay = (top) => nodes().forEach((el, i) => {
      el.getBoundingClientRect = () => ({ top: top + i * 100 - window.scrollY, bottom: top + (i + 1) * 100 - window.scrollY })
    })
    lay(100)
    const at = { path: '/t/1', fullPath: '/t/1', params: { id: '1' }, query: {} }
    saveThreadPlace(at)
    forgetThreadPlaces()
    setActivePinia(createPinia())
    as('spk-alice')
    vi.stubGlobal('scrollY', 0)
    lay(100)
    const { useThreadStore } = await import('src/stores/thread.js')
    useThreadStore().askedId = '1'
    useThreadStore().focusId = 1
    expect(await threadReturn(at, { left: 0, top: 0 })).toEqual({ left: 0, top: 330 })
  })

  it('read nothing back from a damaged saved value', () => {
    sessionStorage.setItem('jot:places', '{not json')
    expect(storedPlace('feed', 'k')).toBeNull()
  })

  it('belong to the speaker even when the node is not known', () => {
    as('spk-alice', null)
    storePlace('feed', 'k', PLACE)
    expect(storedPlace('feed', 'k')).toEqual(PLACE)
    as('spk-alice')
    expect(storedPlace('feed', 'k')).toBeNull()
  })
})

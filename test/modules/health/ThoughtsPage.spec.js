import { afterEach, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../../msw/handlers.js'
import { server } from '../../msw/server.js'
import { stamp } from '../../msw/self-health.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'
import { useOwnThoughtsStore } from 'src/modules/health/stores/own-thoughts.js'

installQuasarPlugin()
setupPage()
afterEach(() => history.replaceState(null, ''))

const LIST = '*/api/fourthought/list'
const MINE = { speaker_id: 'spk-alice', username: 'Alice' }
const NURSE = { speaker_id: 'n', username: 'nurse [0a1b2c3d4e5f]', tier: 'private' }
/** Health thoughts, newest first, as `[id, who]`: ids count down as they get older. */
const hold = (thoughts) => {
  const [like] = rhizome.state.entries
  rhizome.state.entries = thoughts.map(([id, extra]) => ({ ...like, id, thought: `Thought ${id}`, domain: 'health', tier: 'global', reply_to: null, references: [], timestamp: stamp((1000 - id) / 24), ...extra }))
}
const range = (from, to) => Array.from({ length: from - to + 1 }, (_, n) => from - n)
const settled = async () => { const thoughts = useOwnThoughtsStore(); await until(() => !thoughts.loading && (thoughts.done || thoughts.entries.length || thoughts.error)); return thoughts }
const ids = (thoughts) => thoughts.entries.map((e) => e.id)

describe('all of your health thoughts', () => {
  it('has yours and your Nurse\'s, newest first, each once, and nobody else\'s', async () => {
    hold([[9, NURSE], [8, MINE], [7, { speaker_id: 'b', username: 'Bob' }], [6, { ...MINE, tier: 'private' }], [5, { ...NURSE, tier: 'public' }], [4, { ...MINE, domain: 'art' }], [3, NURSE]])
    const { all, find } = await openHealth('/health/thoughts')
    const thoughts = await settled()
    expect(ids(thoughts)).toEqual([9, 8, 6, 3])
    await until(() => find('thoughts').exists())
    expect(find('thoughts').text()).toContain('Thought 3')
    expect(all('load-more')).toHaveLength(0)
  })

  it('goes on a page at a time to the last, in order, however the two are mixed', async () => {
    // The Nurse's are few and old, so that listing ends long after the other has been read.
    hold(range(200, 1).map((id) => [id, id % 50 === 0 || id < 20 ? NURSE : id % 7 === 0 ? { ...MINE, tier: 'private' } : MINE]))
    const { find } = await openHealth('/health/thoughts')
    const thoughts = await settled()
    expect(ids(thoughts)).toEqual(range(200, 171))
    await until(() => find('load-more').exists())
    await find('load-more').trigger('click')
    await until(() => !thoughts.loading)
    expect(ids(thoughts)).toEqual(range(200, 141))
    while (!thoughts.done) await thoughts.more()
    expect(ids(thoughts)).toEqual(range(200, 1))
  })

  it('keeps what it has when a page fails, and Retry goes on without a gap', async () => {
    hold(range(120, 1).map((id) => [id, MINE]))
    const { find } = await openHealth('/health/thoughts')
    const thoughts = await settled()
    server.use(http.get(LIST, () => HttpResponse.json({ error: 'busy' }, { status: 500 })))
    await thoughts.more()
    expect(find('thoughts-error').exists()).toBe(true)
    const before = thoughts.entries.length
    expect(ids(thoughts)).toEqual(range(120, 121 - before))
    server.resetHandlers()
    await find('thoughts-retry').trigger('click')
    await until(() => !thoughts.loading)
    expect(find('thoughts-error').exists()).toBe(false)
    while (!thoughts.done) await thoughts.more()
    expect(ids(thoughts)).toEqual(range(120, 1))
  })

  it('says so when there are none', async () => {
    hold([])
    const { find } = await openHealth('/health/thoughts')
    await until(() => find('no-thoughts').exists())
  })

  it('is as it was on Back from a thread, and read again any other way', async () => {
    hold(range(80, 1).map((id) => [id, MINE]))
    const { router } = await openHealth('/health/thoughts')
    const thoughts = await settled()
    await thoughts.more()
    const had = ids(thoughts)
    await router.push('/t/80')
    // As the browser's history has it, once something was opened from the page.
    history.replaceState({ forward: '/t/80' }, '')
    await router.push('/health/thoughts')
    expect(ids(thoughts)).toEqual(had)
    expect(thoughts.loading).toBe(false)
    await router.push('/t/80')
    history.replaceState({ forward: null }, '')
    await router.push('/health/thoughts')
    expect(thoughts.loading).toBe(true)
    await until(() => !thoughts.loading)
    expect(thoughts.entries.length).toBeLessThan(had.length)
  })

  it('drops an answer that comes after the account changed', async () => {
    hold([[9, MINE]])
    await openHealth('/health/thoughts')
    const thoughts = await settled()
    const late = thoughts.load()
    thoughts.reset()
    await late
    expect(thoughts.entries).toEqual([])
    expect(thoughts.loading).toBe(false)
  })
})

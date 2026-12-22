import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { SEARCH_LIMIT, useThoughtSearch } from 'src/composables/thought-search.js'

const thought = (id, extra = {}) => ({ id, thought: `Thought ${id}.`, type: 'statement', ...extra })

let wrapper
function mountSearch (options) {
  let search
  wrapper = mount(defineComponent({
    setup () {
      search = options ? useThoughtSearch(options) : useThoughtSearch()
      return () => h('div')
    }
  }), { global: { plugins: plugins() } })
  return search
}

// What the node is asked, and a way to answer each list search when the test says.
function heldList () {
  const asked = []
  const answers = []
  server.use(...rhizome({
    'GET /api/fourthought/list': ({ request }) => {
      asked.push(Object.fromEntries(new URL(request.url).searchParams))
      return new Promise((resolve) => answers.push(resolve))
    }
  }))
  return { asked, answers }
}

beforeEach(async () => {
  atNodeOrigin()
  rhizome.signIn('alice')
  await useSessionStore().init()
})
afterEach(async () => {
  wrapper?.unmount()
  wrapper = null
  await resetApp()
})

describe('useThoughtSearch', () => {
  it('finds thoughts that hold the words typed, leaving out votes and those taken already', async () => {
    const { asked, answers } = heldList()
    const search = mountSearch({ taken: (entry) => entry.id === 2, extra: () => 4 })
    search.query.value = '  river '
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    expect(search.searching.value).toBe(true)
    expect(asked[0]).toMatchObject({ q: 'river', limit: String(SEARCH_LIMIT * 3 + 4) })
    answers[0](HttpResponse.json({ entries: [thought(1), thought(2), thought(3, { assessment_of: 1 }), ...[4, 5, 6, 7, 8, 9, 10].map((id) => thought(id))] }))
    await vi.waitFor(() => expect(search.searching.value).toBe(false))
    expect(search.results.value.map((e) => e.id)).toEqual([1, 4, 5, 6, 7, 8])
    expect(search.failed.value).toBe('')
  })

  it('takes nothing as taken by default, and finds nothing in an answer without entries', async () => {
    const { asked, answers } = heldList()
    const search = mountSearch()
    search.query.value = 'river'
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    expect(asked[0].limit).toBe(String(SEARCH_LIMIT * 3))
    answers[0](HttpResponse.json({}))
    await vi.waitFor(() => expect(search.searching.value).toBe(false))
    expect(search.results.value).toEqual([])
  })

  it("reads the thought named by an id or this node's thread link", async () => {
    const search = mountSearch()
    search.query.value = '1'
    await vi.waitFor(() => expect(search.results.value.map((e) => e.id)).toEqual([1]))
    search.query.value = `${NODE}/t/2?peer=x`
    await vi.waitFor(() => expect(search.results.value.map((e) => e.id)).toEqual([2]))
  })

  it('finds nothing when the node gives no thought for an id', async () => {
    server.use(...rhizome({ 'GET /api/fourthought/reference': () => HttpResponse.json({ entry: null }) }))
    const search = mountSearch()
    search.query.value = '7'
    await vi.waitFor(() => expect(search.searching.value).toBe(false))
    expect(search.results.value).toEqual([])
    expect(search.failed.value).toBe('')
  })

  it('says what went wrong, or that no thoughts were found', async () => {
    const search = mountSearch()
    search.query.value = '999999'
    await vi.waitFor(() => expect(search.failed.value).toBe('No thoughts found'))
    expect(search.results.value).toEqual([])

    server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.json({ error: 'Search is down' }, { status: 500 }) }))
    search.query.value = 'river'
    await vi.waitFor(() => expect(search.failed.value).toBe('Search is down'))

    vi.spyOn(useRhizome(), 'list').mockRejectedValue(new Error(''))
    search.query.value = 'rain'
    await vi.waitFor(() => expect(search.failed.value).toBe('No thoughts found'))
    expect(search.searching.value).toBe(false)
  })

  it('drops the answer to an older query, found or failed', async () => {
    const { answers } = heldList()
    const search = mountSearch()
    search.query.value = 'first'
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    search.query.value = 'second'
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    search.query.value = 'third'
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    answers[0](HttpResponse.json({ entries: [thought(1)] }))
    answers[1](HttpResponse.json({ error: 'late failure' }, { status: 500 }))
    answers[2](HttpResponse.json({ entries: [thought(3)] }))
    await vi.waitFor(() => expect(search.results.value.map((e) => e.id)).toEqual([3]))
    expect(search.failed.value).toBe('')
    expect(search.searching.value).toBe(false)
  })

  it('keeps searching while a newer query is still out', async () => {
    const { answers } = heldList()
    const list = vi.spyOn(useRhizome(), 'list')
    const search = mountSearch()
    search.query.value = 'first'
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    search.query.value = 'second'
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[0](HttpResponse.json({ entries: [thought(1)] }))
    // The first answer is in, and dropped; the second is still awaited.
    await list.mock.results[0].value
    await flushPromises()
    expect(search.searching.value).toBe(true)
    expect(search.results.value).toEqual([])
    answers[1](HttpResponse.json({ entries: [thought(2)] }))
    await vi.waitFor(() => expect(search.searching.value).toBe(false))
    expect(search.results.value.map((e) => e.id)).toEqual([2])
  })

  it('empties for blank text, and when cleared, dropping a search still out', async () => {
    const { answers } = heldList()
    const list = vi.spyOn(useRhizome(), 'list')
    const search = mountSearch()
    search.query.value = 'river'
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    search.clear()
    expect(search.query.value).toBe('')
    expect(search.searching.value).toBe(false)
    answers[0](HttpResponse.json({ entries: [thought(1)] }))
    await list.mock.results[0].value
    await flushPromises()
    expect(search.results.value).toEqual([])

    search.query.value = null
    await nextTick()
    expect(search.results.value).toEqual([])
    expect(search.searching.value).toBe(false)
  })

  it('finds nothing when a search by meaning answers without a list', async () => {
    rhizome.state.features = ['semantic_search']
    vi.spyOn(useRhizome(), 'search').mockResolvedValue({})
    const list = vi.spyOn(useRhizome(), 'list')
    const search = mountSearch()
    search.query.value = 'river'
    await vi.waitFor(() => expect(useRhizome().search).toHaveBeenCalled())
    await vi.waitFor(() => expect(search.searching.value).toBe(false))
    expect(search.results.value).toEqual([])
    expect(list).not.toHaveBeenCalled()
  })
})

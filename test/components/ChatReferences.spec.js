import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { QTooltip } from 'quasar'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useChatStore } from 'src/stores/chat.js'
import ChatReferences from 'src/components/ChatReferences.vue'
import ThoughtStrip from 'src/components/ThoughtStrip.vue'
import ICONS from 'src/icons.js'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const PEER = { id: 'x', peer_id: 'peer-1', stake_id: 'fourthought:stake:peer.test:x', type: 'question', thought: 'From a peer.' }
const BARE = { id: 3, peer_id: 'peer-1' }
const ODD = { id: 4, type: 'oddity', thought: 'Of no known type.' }

/** The node's search finds `entries`, whatever was asked. */
const finds = (entries) => server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.json({ entries }) }))

async function mountReferences (props = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/chat', component: { template: '<div />' } },
    { path: '/t/:id', component: { template: '<div />' } }
  ])
  await router.push('/chat')
  const wrapper = mount(ChatReferences, { props, attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)

async function search (wrapper, text) {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await find(wrapper, 'chat-reference-search').setValue(text)
  await vi.advanceTimersByTimeAsync(300)
  vi.useRealTimers()
  await flushPromises()
}

describe('ChatReferences', () => {
  it('lists the thoughts attached to the next message, and removes one from its button alone', async () => {
    const chat = useChatStore()
    chat.attach({ id: 1, type: 'statement', thought: 'Here.' })
    chat.attach(PEER)
    const { router, wrapper } = await mountReferences()
    expect(findAll(wrapper, 'chat-reference')).toHaveLength(2)
    const remove = findAll(wrapper, 'chat-reference-remove')[1]
    // Its keys stay with the button: the thought neither opens nor unfolds.
    await remove.trigger('keydown', { key: 'Enter' })
    await remove.trigger('keydown', { key: ' ' })
    expect(router.currentRoute.value.path).toBe('/chat')
    expect(findAll(wrapper, 'chat-reference')[1].find('[aria-expanded="true"]').exists()).toBe(false)
    remove.findComponent(QTooltip).vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent.trim()).toBe('Remove'))
    await remove.trigger('click')
    expect(chat.attached.map((r) => r.id)).toEqual(['1'])
  })

  it('says which stand for their whole thread', async () => {
    const chat = useChatStore()
    chat.attach({ id: 1, type: 'statement', thought: 'Here.' })
    chat.attach({ id: 2, type: 'statement', thought: 'All of it.', thread: true })
    const { wrapper } = await mountReferences()
    expect(findAll(wrapper, 'chat-reference').map((r) => r.text().includes('Whole thread'))).toEqual([false, true])
  })

  it("opens an attached thought's thread, through its peer when it has one", async () => {
    const chat = useChatStore()
    chat.attach({ id: 1, type: 'statement', thought: 'Here.' })
    chat.attach(PEER)
    const { router, wrapper } = await mountReferences()
    await findAll(wrapper, 'reference-open')[1].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/fourthought%3Astake%3Apeer.test%3Ax?peer=peer-1')
    await findAll(wrapper, 'reference-open')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/1')
  })

  it('finds thoughts to attach, marking one of no known type as a reference, and attaches the one chosen', async () => {
    finds([ODD, BARE, PEER])
    const { wrapper } = await mountReferences({ open: true })
    await search(wrapper, 'anything')
    const strips = wrapper.findAllComponents(ThoughtStrip)
    expect(strips.map((s) => s.text())).toEqual(['Of no known type.', '', 'From a peer.'])
    expect(strips[0].props('icon')).toBe(ICONS.reference)
    expect(strips[2].props('icon')).toBe(ICONS.question)
    await findAll(wrapper, 'chat-reference-option')[2].trigger('keydown', { key: ' ' })
    expect(useChatStore().attached).toEqual([{ id: 'fourthought:stake:peer.test:x', peer_id: 'peer-1', type: 'question', thought: 'From a peer.' }])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('leaves out of the results the thoughts attached already', async () => {
    finds([ODD, { id: 5, thought: 'Five.' }])
    useChatStore().attach({ id: 5, thought: 'Five.' })
    const { wrapper } = await mountReferences({ open: true })
    await search(wrapper, 'anything')
    expect(findAll(wrapper, 'chat-reference-option').map((o) => o.text())).toEqual(['Of no known type.'])
  })

  it('says when nothing was found, and why a search failed', async () => {
    finds([])
    const { wrapper } = await mountReferences({ open: true })
    await search(wrapper, 'nothing')
    expect(find(wrapper, 'chat-reference-none').text()).toBe('No thoughts found')
    server.use(...rhizome({ 'GET /api/fourthought/list': () => HttpResponse.json({ error: 'search is down' }, { status: 500 }) }))
    await search(wrapper, 'again')
    expect(find(wrapper, 'chat-reference-failed').text()).toBe('search is down')
    expect(find(wrapper, 'chat-reference-none').exists()).toBe(false)
  })

  describe('editing an earlier message', () => {
    it('adds the thought chosen to its own list, a peer\'s by its stake, and leaves the next message alone', async () => {
      finds([PEER, BARE, ODD])
      const { wrapper } = await mountReferences({ open: true, references: [] })
      for (const i of [0, 1, 2]) {
        await search(wrapper, 'anything')
        await findAll(wrapper, 'chat-reference-option')[i].trigger('keydown', { key: 'Enter' })
      }
      expect(wrapper.emitted('update:references')).toEqual([
        [[{ id: 'fourthought:stake:peer.test:x', peer_id: 'peer-1', type: 'question', thought: 'From a peer.' }]],
        [[{ id: '3', peer_id: 'peer-1', type: null, thought: '' }]],
        [[{ id: '4', peer_id: null, type: 'oddity', thought: 'Of no known type.' }]]
      ])
      expect(useChatStore().attached).toEqual([])
    })

    it('adds nothing twice when the thought chosen was added meanwhile', async () => {
      finds([{ id: 5, thought: 'Five.' }])
      const { wrapper } = await mountReferences({ open: true, references: [] })
      await search(wrapper, 'anything')
      await wrapper.setProps({ references: [{ id: '5', peer_id: null, type: null, thought: 'Five.' }] })
      await findAll(wrapper, 'chat-reference-option')[0].trigger('click')
      expect(wrapper.emitted('update:references')).toBeUndefined()
      expect(wrapper.emitted('update:open')).toEqual([[false]])
    })

    it('removes a thought from its own list', async () => {
      const references = [{ id: '1', peer_id: null, type: 'statement', thought: 'Here.' }, { id: '1', peer_id: 'peer-1', type: null, thought: 'There.' }]
      const { wrapper } = await mountReferences({ references })
      await findAll(wrapper, 'chat-reference-remove')[1].trigger('click')
      expect(wrapper.emitted('update:references')).toEqual([[[references[0]]]])
    })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { NODE } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import ComposePage from 'src/pages/ComposePage.vue'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const Feed = { name: 'Feed', render: () => null }

async function mountCompose (path, beforeMount = () => {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/', component: Feed },
    { path: '/compose', component: ComposePage }
  ])
  await router.push(path)
  beforeMount(router)
  const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

describe('ComposePage', () => {
  it('is a q-page', async () => {
    const { wrapper } = await mountCompose('/compose')
    expect(wrapper.find('.q-page').exists()).toBe(true)
  })

  it('prefills from the query, then drops those keys from the URL', async () => {
    const { router } = await mountCompose(`/compose?text=Hello%20there&ref=${encodeURIComponent(NODE + '/t/2')}&reply=1&keep=y#h`)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose?keep=y#h'))
    const composer = useComposerStore()
    expect(composer.draft).toMatchObject({ thought: 'Hello there', reply_to: 1, peer_id: null })
    expect(composer.draft.references.map((r) => r.id)).toEqual([2])
    expect(composer.replyTarget).toMatchObject({ id: 1 })
    expect(router.currentRoute.value.fullPath).toBe('/compose?keep=y#h')
  })

  it('takes the first of repeated keys and ignores invalid ids', async () => {
    const { router } = await mountCompose('/compose?text=A&text=B&ref=nope&reply=nope')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    const composer = useComposerStore()
    expect(composer.draft).toMatchObject({ thought: 'A', reply_to: null, references: [] })
    expect(router.currentRoute.value.fullPath).toBe('/compose')
  })

  it('appends a shared web page URL to the shared text', async () => {
    const { router } = await mountCompose('/compose?title=Page&text=Worth%20reading&ref=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    const composer = useComposerStore()
    expect(composer.draft.thought).toBe('Worth reading\nhttps://example.com/a?b=1')
    expect(composer.draft.references).toEqual([])
  })

  it('appends a shared URL to the title, or uses it alone', async () => {
    const { router } = await mountCompose('/compose?title=Page&ref=http%3A%2F%2Fexample.com%2F')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(useComposerStore().draft.thought).toBe('Page\nhttp://example.com/')
  })

  it('appends a shared URL to an existing draft', async () => {
    rhizome.signIn('alice')
    const composer = useComposerStore()
    await composer.load()
    composer.update({ thought: 'Unsent.' })
    const { router } = await mountCompose('/compose?ref=https%3A%2F%2Fexample.com%2F')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(composer.draft.thought).toBe('Unsent.\nhttps://example.com/')
  })

  it('uses a shared URL alone as the thought of an empty draft', async () => {
    const { router } = await mountCompose('/compose?ref=https%3A%2F%2Fexample.com%2F')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(useComposerStore().draft.thought).toBe('https://example.com/')
  })

  it('keeps a thread URL as a reference, and drops a ref with another scheme', async () => {
    const { router } = await mountCompose(`/compose?text=T&ref=${encodeURIComponent(NODE + '/t/2')}`)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    const composer = useComposerStore()
    expect(composer.draft.thought).toBe('T')
    expect(composer.draft.references.map((r) => r.id)).toEqual([2])
    await router.push('/')
    await router.push('/compose?text=U&ref=ftp%3A%2F%2Fexample.com%2F')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(composer.draft.thought).toBe('U')
  })

  it('drops a ref that only looks like a web URL', async () => {
    const { router } = await mountCompose('/compose?text=V&ref=https%3A%2F%2F')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(useComposerStore().draft.thought).toBe('V')
  })

  it('keeps the draft text when the query has none', async () => {
    rhizome.signIn('alice')
    const composer = useComposerStore()
    await composer.load()
    composer.update({ thought: 'Unsent.' })
    const { router } = await mountCompose('/compose?ref=3')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(composer.draft.thought).toBe('Unsent.')
    expect(composer.draft.references.map((r) => r.id)).toEqual([3])
    expect(router.currentRoute.value.fullPath).toBe('/compose')
  })

  it('uses a shared title as the thought when there is no text', async () => {
    const { router } = await mountCompose('/compose?title=Shared%20title&keep=y')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose?keep=y'))
    expect(useComposerStore().draft.thought).toBe('Shared title')
  })

  it('prefers shared text over a shared title', async () => {
    const { router } = await mountCompose('/compose?title=Ignored&text=Body')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/compose'))
    expect(useComposerStore().draft.thought).toBe('Body')
  })

  it('leaves the URL alone without prefill keys', async () => {
    let replace
    const { router } = await mountCompose('/compose?keep=y', (r) => { replace = vi.spyOn(r, 'replace') })
    expect(replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/compose?keep=y')
  })

  it('goes to the feed after queueing in the outbox', async () => {
    const { router, wrapper } = await mountCompose('/compose')
    wrapper.findComponent(ThoughtComposer).vm.$emit('queued')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
  })

  it('navigates once for a run that stakes several and queues some', async () => {
    const { router, wrapper } = await mountCompose('/compose')
    const push = vi.spyOn(router, 'push')
    const composer = wrapper.findComponent(ThoughtComposer)
    composer.vm.$emit('staked', { id: 4 })
    composer.vm.$emit('staked', { id: 5 })
    composer.vm.$emit('queued')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('goes to the feed after staking', async () => {
    const { router, wrapper } = await mountCompose('/compose')
    wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 4 })
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
  })

  it('returns the composer to single mode when the page is left', async () => {
    const { router } = await mountCompose('/compose')
    useComposerStore().mode = 'multi'
    await router.push('/')
    await flushPromises()
    expect(useComposerStore().mode).toBe('single')
  })
})

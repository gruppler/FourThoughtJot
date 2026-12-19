import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDialog, Screen } from 'quasar'
import { NODE } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useFeedStore } from 'src/stores/feed.js'
import FeedPage from 'src/pages/FeedPage.vue'
import ComposeDialog from 'src/components/ComposeDialog.vue'
import ThoughtComposer from 'src/components/ThoughtComposer.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const Stub = { name: 'Stub', render: () => null }

/** The feed at `path`, where `/compose` is the compose dialog's deep link. */
async function mountCompose (path, beforeMount = () => {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/', component: FeedPage },
    { path: '/compose', component: FeedPage },
    { path: '/t/:id', component: Stub }
  ])
  await router.push(path)
  beforeMount(router)
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const dialog = (wrapper) => wrapper.findComponent(ComposeDialog)
const isOpen = (wrapper) => dialog(wrapper).findComponent(QDialog).props('modelValue')
const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)

describe('ComposeDialog', () => {
  it('fits the part of the screen a keyboard leaves visible, and the whole screen again once it goes', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 })
    vi.stubGlobal('visualViewport', viewport)
    vi.stubGlobal('innerHeight', 800)
    const { wrapper } = await mountCompose('/#compose')
    const fit = () => dialog(wrapper).vm.keyboardFit
    expect(fit()).toBeUndefined()
    Object.assign(viewport, { height: 420, offsetTop: 30 })
    viewport.dispatchEvent(new Event('resize'))
    expect(fit()).toEqual({ height: '420px', maxHeight: '420px', transform: 'translateY(30px)' })
    Object.assign(viewport, { height: 800, offsetTop: 0 })
    viewport.dispatchEvent(new Event('resize'))
    expect(fit()).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('fills the screen on a phone, its card fitting what a keyboard leaves', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 })
    vi.stubGlobal('visualViewport', viewport)
    vi.stubGlobal('innerHeight', 800)
    try {
      const { wrapper } = await mountCompose('/#compose')
      await vi.waitFor(() => expect(inBody('compose-dialog')).not.toBeNull())
      Object.assign(viewport, { height: 420, offsetTop: 30 })
      viewport.dispatchEvent(new Event('resize'))
      await flushPromises()
      // Wider than a phone, the card keeps its own size.
      expect(dialog(wrapper).findComponent(QDialog).props('maximized')).toBe(false)
      expect(inBody('compose-dialog').style.height).toBe('')
      // Quasar measured the screen on its first install; narrow it after that.
      Screen.lt.sm = true
      await flushPromises()
      expect(dialog(wrapper).findComponent(QDialog).props('maximized')).toBe(true)
      expect(inBody('compose-dialog').style.height).toBe('420px')
      expect(inBody('compose-dialog').style.transform).toBe('translateY(30px)')
    } finally {
      Screen.lt.sm = false
      vi.unstubAllGlobals()
    }
  })

  describe('the /compose deep link', () => {
    it('renders the feed with the dialog open', async () => {
      const { wrapper } = await mountCompose('/compose')
      expect(wrapper.find('.feed-page').exists()).toBe(true)
      expect(isOpen(wrapper)).toBe(true)
      await vi.waitFor(() => expect(inBody('compose-dialog')).not.toBeNull())
      expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(true)
    })

    it('opens prefilled from ?text as the feed with #compose, and closing goes to /', async () => {
      const { router, wrapper } = await mountCompose('/compose?text=Shared%20text')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(isOpen(wrapper)).toBe(true)
      expect(useComposerStore().draft.thought).toBe('Shared text')
      await vi.waitFor(() => expect(inBody('compose-close')).not.toBeNull())
      inBody('compose-close').click()
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
      expect(isOpen(wrapper)).toBe(false)
      expect(useComposerStore().draft.thought).toBe('Shared text')
    })

    it('opens when the feed navigates to it', async () => {
      const { router, wrapper } = await mountCompose('/')
      expect(isOpen(wrapper)).toBe(false)
      await router.push('/compose?text=Later')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(isOpen(wrapper)).toBe(true)
      expect(useComposerStore().draft.thought).toBe('Later')
    })

    it('closes when Back leaves #compose for the feed', async () => {
      const { router, wrapper } = await mountCompose('/')
      await router.push('/#compose')
      await vi.waitFor(() => expect(isOpen(wrapper)).toBe(true))
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
    })

    it('closes from the dialog itself, leaving the deep link but keeping the feed\'s filters', async () => {
      const { router, wrapper } = await mountCompose('/compose?type=question&text=hi')
      await flushPromises()
      dialog(wrapper).findComponent(QDialog).vm.$emit('update:modelValue', false)
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?type=question'))
      expect(isOpen(wrapper)).toBe(false)
    })
  })

  describe('share-target query handling', () => {
    it('prefills from the query, then drops those keys from the URL', async () => {
      const { router } = await mountCompose(`/compose?text=Hello%20there&ref=${encodeURIComponent(NODE + '/t/2')}&reply=1&keep=y#h`)
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?keep=y#compose'))
      const composer = useComposerStore()
      expect(composer.draft).toMatchObject({ thought: 'Hello there', reply_to: 1, peer_id: null })
      expect(composer.draft.references.map((r) => r.id)).toEqual([2])
      expect(composer.replyTarget).toMatchObject({ id: 1 })
      expect(router.currentRoute.value.fullPath).toBe('/?keep=y#compose')
    })

    it('takes the first of repeated keys and ignores invalid ids', async () => {
      const { router } = await mountCompose('/compose?text=A&text=B&ref=nope&reply=nope')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      const composer = useComposerStore()
      expect(composer.draft).toMatchObject({ thought: 'A', reply_to: null, references: [] })
      expect(router.currentRoute.value.fullPath).toBe('/#compose')
    })

    it('appends a shared web page URL to the shared text', async () => {
      const { router } = await mountCompose('/compose?title=Page&text=Worth%20reading&ref=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      const composer = useComposerStore()
      expect(composer.draft.thought).toBe('Worth reading\nhttps://example.com/a?b=1')
      expect(composer.draft.references).toEqual([])
    })

    it('appends a shared URL to the title, or uses it alone', async () => {
      const { router } = await mountCompose('/compose?title=Page&ref=http%3A%2F%2Fexample.com%2F')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(useComposerStore().draft.thought).toBe('Page\nhttp://example.com/')
    })

    it('appends a shared URL to an existing draft', async () => {
      rhizome.signIn('alice')
      const composer = useComposerStore()
      await composer.load()
      composer.update({ thought: 'Unsent.' })
      const { router } = await mountCompose('/compose?ref=https%3A%2F%2Fexample.com%2F')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(composer.draft.thought).toBe('Unsent.\nhttps://example.com/')
    })

    it('uses a shared URL alone as the thought of an empty draft', async () => {
      const { router } = await mountCompose('/compose?ref=https%3A%2F%2Fexample.com%2F')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(useComposerStore().draft.thought).toBe('https://example.com/')
    })

    it('keeps a thread URL as a reference, and drops a ref with another scheme', async () => {
      const { router } = await mountCompose(`/compose?text=T&ref=${encodeURIComponent(NODE + '/t/2')}`)
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      const composer = useComposerStore()
      expect(composer.draft.thought).toBe('T')
      expect(composer.draft.references.map((r) => r.id)).toEqual([2])
      await router.push('/')
      await router.push('/compose?text=U&ref=ftp%3A%2F%2Fexample.com%2F')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(composer.draft.thought).toBe('U')
    })

    it('drops a ref that only looks like a web URL', async () => {
      const { router } = await mountCompose('/compose?text=V&ref=https%3A%2F%2F')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(useComposerStore().draft.thought).toBe('V')
    })

    it('keeps the draft text when the query has none', async () => {
      rhizome.signIn('alice')
      const composer = useComposerStore()
      await composer.load()
      composer.update({ thought: 'Unsent.' })
      const { router } = await mountCompose('/compose?ref=3')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(composer.draft.thought).toBe('Unsent.')
      expect(composer.draft.references.map((r) => r.id)).toEqual([3])
      expect(router.currentRoute.value.fullPath).toBe('/#compose')
    })

    it('uses a shared title as the thought when there is no text', async () => {
      const { router } = await mountCompose('/compose?title=Shared%20title&keep=y')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?keep=y#compose'))
      expect(useComposerStore().draft.thought).toBe('Shared title')
    })

    it('prefers shared text over a shared title', async () => {
      const { router } = await mountCompose('/compose?title=Ignored&text=Body')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      expect(useComposerStore().draft.thought).toBe('Body')
    })

    it('keeps the rest of the query without prefill keys', async () => {
      const { router } = await mountCompose('/compose?keep=y')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/?keep=y#compose'))
    })

    it('reads the query once, not on a later change of the query alone', async () => {
      const { router } = await mountCompose('/compose?text=Once')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/#compose'))
      useComposerStore().update({ thought: 'Edited.' })
      await router.replace('/?text=Again#compose')
      await flushPromises()
      expect(useComposerStore().draft.thought).toBe('Edited.')
    })
  })

  describe('closing', () => {
    it('goes to the feed after queueing in the outbox', async () => {
      const { router, wrapper } = await mountCompose('/compose')
      wrapper.findComponent(ThoughtComposer).vm.$emit('queued')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
      expect(isOpen(wrapper)).toBe(false)
    })

    it('navigates once for a run that stakes several and queues some', async () => {
      const { router, wrapper } = await mountCompose('/compose')
      const replace = vi.spyOn(router, 'replace')
      const composer = wrapper.findComponent(ThoughtComposer)
      composer.vm.$emit('staked', { id: 4 })
      composer.vm.$emit('staked', { id: 5 })
      composer.vm.$emit('queued')
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
      expect(replace).toHaveBeenCalledTimes(1)
    })

    it('reloads the feed once after a run that stakes several and queues some', async () => {
      const { wrapper } = await mountCompose('/compose')
      const load = vi.spyOn(useFeedStore(), 'load')
      const composer = wrapper.findComponent(ThoughtComposer)
      composer.vm.$emit('staked', { id: 4 })
      composer.vm.$emit('staked', { id: 5 })
      composer.vm.$emit('queued')
      await flushPromises()
      expect(load).toHaveBeenCalledTimes(1)
    })

    it('a stake does not report a dismissal; a later close does', async () => {
      const { wrapper } = await mountCompose('/compose')
      const q = dialog(wrapper).findComponent(QDialog)
      q.vm.$emit('update:modelValue', true)
      await flushPromises()
      expect(isOpen(wrapper)).toBe(true)
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 4 })
      await flushPromises()
      expect(dialog(wrapper).emitted('dismissed')).toBeUndefined()
      q.vm.$emit('update:modelValue', false)
      expect(dialog(wrapper).emitted('dismissed')).toHaveLength(1)
    })

    it('leaves the feed as it is when closed without a stake', async () => {
      const { wrapper } = await mountCompose('/compose')
      const load = vi.spyOn(useFeedStore(), 'load')
      dialog(wrapper).findComponent(QDialog).vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(load).not.toHaveBeenCalled()
    })

    it('goes to the feed after staking', async () => {
      const { router, wrapper } = await mountCompose('/compose')
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 4 })
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'))
      expect(isOpen(wrapper)).toBe(false)
    })

    it('closes again after a stake in a later opening', async () => {
      const { wrapper } = await mountCompose('/')
      await wrapper.find('[data-test="compose"]').trigger('click')
      await flushPromises()
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 4 })
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      await vi.waitFor(() => expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(false))
      await wrapper.find('[data-test="compose"]').trigger('click')
      await vi.waitFor(() => expect(wrapper.findComponent(ThoughtComposer).exists()).toBe(true))
      wrapper.findComponent(ThoughtComposer).vm.$emit('staked', { id: 5 })
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
    })

  })
})

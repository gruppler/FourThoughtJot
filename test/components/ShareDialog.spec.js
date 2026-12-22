import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { QDialog } from 'quasar'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import ShareDialog from 'src/components/ShareDialog.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(() => { vi.unstubAllGlobals(); return resetApp() })

const LOCAL = { id: 1, thought: 'The river is rising.', tier: 'local', stake_id: 'fourthought:stake:abc:1' }

async function mountDialog (entry = LOCAL, { before = () => {} } = {}) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  await useFeedStore().loadPeers()
  before()
  const wrapper = mount(ShareDialog, { props: { modelValue: true, entry }, attachTo: document.body, global: { plugins: plugins() } })
  await vi.waitFor(() => expect(link()).not.toBe(undefined))
  return wrapper
}

/** The page as the extension shows it, not on the web. */
const inExtension = () => vi.stubGlobal('location', {
  protocol: 'chrome-extension:',
  origin: 'chrome-extension://jot',
  host: 'jot',
  hostname: 'jot',
  href: 'chrome-extension://jot/www/index.html',
  pathname: '/www/index.html',
  search: '',
  hash: ''
})
const inBody = (name) => [...document.body.querySelectorAll(`[data-test="${name}"]`)]
const link = () => inBody('share-link')[0]?.querySelector('input')?.value ?? inBody('share-link')[0]?.value
const select = (wrapper) => wrapper.findComponent({ name: 'QSelect' })

describe('ShareDialog', () => {
  it("starts on this Jot's thread link and offers each node", async () => {
    const wrapper = await mountDialog()
    await vi.waitFor(() => expect(link()).toBe(`${location.origin}/t/1`))
    expect(select(wrapper).props('options').map((o) => o.label)).toEqual(['This Jot', 'Home', 'Peer One'])
  })

  it("links through a node's advertised app, or says it has none", async () => {
    rhizome.state.appUrl = 'https://home.example'
    rhizome.state.peers = [{ node_id: 'peer-1', name: 'Peer One', manifest: { app_url: 'http://localhost:9' } }]
    const wrapper = await mountDialog()
    await vi.waitFor(() => expect(select(wrapper).props('options')).toHaveLength(3))
    const home = select(wrapper).props('options')[1].value
    select(wrapper).vm.$emit('update:modelValue', home)
    await vi.waitFor(() => expect(link()).toBe(`https://home.example/fourthought?node=${encodeURIComponent(home)}&thought=abc%3A1`))
    select(wrapper).vm.$emit('update:modelValue', 'peer-1')
    await vi.waitFor(() => expect(inBody('share-message')[0]?.textContent).toContain('Peer One has not advertised a browser address'))
    expect(inBody('share-copy')[0].disabled).toBe(true)
  })

  it('copies the link', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    await mountDialog()
    await vi.waitFor(() => expect(inBody('share-copy')[0].disabled).toBe(false))
    inBody('share-copy')[0].click()
    await vi.waitFor(() => expect(inBody('share-message')[0]?.textContent).toContain('Link copied.'))
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/t/1`)
  })

  it("offers the device's share sheet where there is one", async () => {
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, share })
    await mountDialog()
    await vi.waitFor(() => expect(inBody('share-native')[0].disabled).toBe(false))
    inBody('share-native')[0].click()
    await vi.waitFor(() => expect(share).toHaveBeenCalledWith({ title: 'FourThought Jot', text: 'The river is rising.', url: `${location.origin}/t/1` }))
  })

  it('selects the link for copying by hand when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
    await mountDialog()
    await vi.waitFor(() => expect(inBody('share-copy')[0].disabled).toBe(false))
    const input = inBody('share-link')[0].querySelector('input') ?? inBody('share-link')[0]
    const selectText = vi.spyOn(input, 'select')
    inBody('share-copy')[0].click()
    await vi.waitFor(() => expect(inBody('share-message')[0]?.textContent).toContain('Copy the selected link.'))
    expect(inBody('share-message')[0].classList).toContain('text-positive')
    expect(selectText).toHaveBeenCalled()
  })

  it('selects the whole link when it is focused', async () => {
    await mountDialog()
    const input = inBody('share-link')[0].querySelector('input') ?? inBody('share-link')[0]
    const selectText = vi.spyOn(input, 'select')
    input.focus()
    await vi.waitFor(() => expect(selectText).toHaveBeenCalled())
  })

  it('lets a device without a share sheet copy only', async () => {
    await mountDialog()
    expect(inBody('share-native')).toHaveLength(0)
    expect(inBody('share-copy')).toHaveLength(1)
  })

  it('ignores a share sheet closed without sharing', async () => {
    const share = vi.fn(async () => { throw new DOMException('Share canceled', 'AbortError') })
    vi.stubGlobal('navigator', { ...navigator, share })
    await mountDialog()
    await vi.waitFor(() => expect(inBody('share-native')[0].disabled).toBe(false))
    inBody('share-native')[0].click()
    await vi.waitFor(() => expect(share).toHaveBeenCalled())
    await flushPromises()
    expect(inBody('share-message')).toHaveLength(0)
  })

  it('offers only the nodes from inside the extension, naming a peer without a name by its id', async () => {
    rhizome.state.appUrl = 'https://home.example'
    rhizome.state.peers = [{ node_id: 'peer-2' }]
    const wrapper = await mountDialog(LOCAL, { before: inExtension })
    await vi.waitFor(() => expect(select(wrapper).props('options').map((o) => o.label)).toEqual(['Home', 'peer-2']))
    await vi.waitFor(() => expect(link()).toMatch(/^https:\/\/home\.example\/fourthought\?/))
  })

  it('starts on the first node when none has an app, and says so', async () => {
    const wrapper = await mountDialog(LOCAL, { before: inExtension })
    await vi.waitFor(() => expect(select(wrapper).props('modelValue')).toBe(select(wrapper).props('options')[0].value))
    await vi.waitFor(() => expect(inBody('share-message')[0]?.textContent).toBe('Home has not advertised a browser address for shared links yet.'))
    expect(inBody('share-message')[0].classList).toContain('text-negative')
    expect(link()).toBe('')
  })

  it('names an unnamed node "This node", and asks for a reload when the thought has no portable id', async () => {
    server.use(...rhizome({ 'GET /.well-known/rhizome': () => HttpResponse.json({ node_id: 'rhizome:home' }) }))
    rhizome.state.peers = []
        const unnamed = await mountDialog(LOCAL, { before: inExtension })
    await vi.waitFor(() => expect(inBody('share-message')[0]?.textContent).toBe('This node has not advertised a browser address for shared links yet.'))
    unnamed.unmount()
    await mountDialog({ id: 1, thought: 'Not yet staked.', tier: 'local' }, { before: inExtension })
    await vi.waitFor(() => expect(inBody('share-message')[0]?.textContent).toBe('Reload the thought to get its share link.'))
  })

  it('offers what it can without the node\'s manifest, and nothing when there is nothing', async () => {
    server.use(...rhizome({ 'GET /.well-known/rhizome': () => HttpResponse.json({ error: 'offline' }, { status: 503 }) }))
    const wrapper = await mountDialog()
    await vi.waitFor(() => expect(link()).toBe(`${location.origin}/t/1`))
    expect(select(wrapper).props('options').map((o) => o.label)).toEqual(['This Jot', 'Peer One'])
    wrapper.unmount()
    rhizome.state.peers = []
    let manifest
    const empty = await mountDialog(LOCAL, {
      before: () => {
        inExtension()
        manifest = vi.spyOn(useRhizome(), 'manifest')
      }
    })
    await vi.waitFor(() => expect(manifest).toHaveBeenCalled())
    await vi.waitFor(() => expect(select(empty).props('loading')).toBe(false))
    expect(select(empty).props('options')).toEqual([])
    expect(select(empty).props('modelValue')).toBeNull()
    expect(inBody('share-message')).toHaveLength(0)
    expect(inBody('share-copy')[0].disabled).toBe(true)
  })

  it('keeps the choice made when shown again, and closes from its close button', async () => {
    const wrapper = await mountDialog()
    await vi.waitFor(() => expect(select(wrapper).props('options')).toHaveLength(3))
    select(wrapper).vm.$emit('update:modelValue', 'peer-1')
    await flushPromises()
    wrapper.findComponent(QDialog).vm.$emit('show')
    await vi.waitFor(() => expect(select(wrapper).props('loading')).toBe(false))
    await flushPromises()
    expect(select(wrapper).props('modelValue')).toBe('peer-1')
    document.body.querySelector('[data-test="share"] [aria-label="Close"]').click()
    await vi.waitFor(() => expect(wrapper.emitted('update:modelValue')).toEqual([[false]]))
  })
})

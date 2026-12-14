import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import ShareDialog from 'src/components/ShareDialog.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(() => { vi.unstubAllGlobals(); return resetApp() })

const LOCAL = { id: 1, thought: 'The river is rising.', tier: 'local', stake_id: 'fourthought:stake:abc:1' }

async function mountDialog (entry = LOCAL) {
  rhizome.signIn('alice')
  await useSessionStore().init()
  await useFeedStore().loadPeers()
  const wrapper = mount(ShareDialog, { props: { modelValue: true, entry }, attachTo: document.body, global: { plugins: plugins() } })
  await vi.waitFor(() => expect(link()).not.toBe(undefined))
  return wrapper
}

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
})

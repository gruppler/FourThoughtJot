import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { POLL_MS, SAFETY_MS, useFeedListener } from 'src/composables/feed-listener.js'

class FakeSocket {
  static all = []
  constructor (url) {
    this.url = url
    this.readyState = 0
    FakeSocket.all.push(this)
  }

  open () {
    this.readyState = 1
    this.onopen?.()
  }

  send () {}
  close () {
    this.readyState = 3
    this.onclose?.()
  }
}

let hidden = false
beforeEach(() => {
  atNodeOrigin()
  hidden = false
  FakeSocket.all = []
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
})
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete document.visibilityState
  await resetApp()
})

async function listen ({ features = [], before = () => {} } = {}) {
  rhizome.state.features = features
  rhizome.signIn('alice')
  await useSessionStore().init()
  before()
  const feed = useFeedStore()
  const check = vi.spyOn(feed, 'checkNew').mockResolvedValue()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const wrapper = mount(defineComponent({ setup () { useFeedListener(); return () => h('div') } }), { global: { plugins: plugins() } })
  await flushPromises()
  return { wrapper, check }
}

const setHidden = (value) => {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useFeedListener', () => {
  it('checks on a timer while visible, and at once on coming back', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen()
    expect(FakeSocket.all).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(1)

    setHidden(true)
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(check).toHaveBeenCalledTimes(1)
    setHidden(false)
    expect(check).toHaveBeenCalledTimes(2)

    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('follows the node\'s feed events where it offers them, checking once per burst', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    const [socket] = FakeSocket.all
    expect(socket.url).toBe(`ws://${window.location.host}/ws/fourthought/feed`)
    socket.open()
    expect(check).toHaveBeenCalledTimes(1)

    socket.onmessage({ data: '{"type":"changed"}' })
    socket.onmessage({ data: '{"type":"changed"}' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).toHaveBeenCalledTimes(2)
    // No 30-second checks while the socket is up; a slow one still runs.
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(check).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(SAFETY_MS)
    expect(check).toHaveBeenCalledTimes(3)

    // A dropped socket reconnects, and polls meanwhile.
    socket.onclose()
    await vi.advanceTimersByTimeAsync(2500)
    expect(FakeSocket.all).toHaveLength(2)
    wrapper.unmount()
    expect(FakeSocket.all[1].readyState).toBe(3)
  })

  it('does not take the heartbeat of a quiet node for a change', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    const [socket] = FakeSocket.all
    socket.open()
    check.mockClear()
    for (let beat = 0; beat < 3; beat++) {
      await vi.advanceTimersByTimeAsync(30000)
      socket.onmessage({ data: '{"type": "heartbeat"}' })
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(check).not.toHaveBeenCalled()
    socket.onmessage({ data: '{"type": "changed"}' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('waits longer each time the node turns it away for having too many listeners', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    check.mockClear()
    const refuse = () => {
      const socket = FakeSocket.all.at(-1)
      socket.open()
      socket.onmessage({ data: '{"type": "failed", "error": "too many listeners"}' })
      socket.close()
    }
    for (const pause of [2000, 5000, 15000]) {
      const tries = FakeSocket.all.length
      refuse()
      await vi.advanceTimersByTimeAsync(pause - 100)
      expect(FakeSocket.all).toHaveLength(tries)
      await vi.advanceTimersByTimeAsync(200)
      expect(FakeSocket.all).toHaveLength(tries + 1)
    }
    // Once for each time the socket opened, and never for the refusal itself.
    expect(check).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('leaves the feed alone when only a notification changed', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    const [socket] = FakeSocket.all
    socket.open()
    check.mockClear()
    socket.onmessage({ data: '{"type": "activity"}' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shares one connection with whatever else listens in the tab', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    const [socket] = FakeSocket.all
    socket.open()
    const second = mount(defineComponent({ setup () { useFeedListener(); return () => h('div') } }))
    await flushPromises()
    expect(FakeSocket.all).toHaveLength(1)
    // Told at once, as the first was when the connection opened.
    expect(check).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    expect(socket.readyState).toBe(1)
    second.unmount()
    expect(socket.readyState).toBe(3)
  })

  it('opens the events over TLS on a page served over https', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    // The node's API is still asked at its own origin; only the page moves.
    const { wrapper } = await listen({ features: ['feed_events'], before: () => window.happyDOM.setURL('https://node.test/') })
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    expect(FakeSocket.all[0].url).toBe('wss://node.test/ws/fourthought/feed')
    wrapper.unmount()
  })

  it('checks on a timer in the extension', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.stubEnv('MODE', 'bex')
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(1)
    expect(FakeSocket.all).toHaveLength(0)
    wrapper.unmount()
  })

  it('checks on a timer where the browser has no sockets', async () => {
    vi.stubGlobal('WebSocket', undefined)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('checks on a timer when asking what the node offers fails', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({
      features: ['feed_events'],
      before: () => vi.spyOn(useCapabilitiesStore(), 'supports').mockRejectedValue(new Error('offline'))
    })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(FakeSocket.all).toHaveLength(0)
    expect(check).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('checks on a timer when the browser refuses to open the socket', async () => {
    vi.stubGlobal('WebSocket', class { constructor () { throw new Error('blocked') } })
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('opens no socket for a page unmounted while asking what the node offers', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    rhizome.state.features = ['feed_events']
    rhizome.signIn('alice')
    await useSessionStore().init()
    vi.spyOn(useFeedStore(), 'checkNew').mockResolvedValue()
    const wrapper = mount(defineComponent({ setup () { useFeedListener(); return () => h('div') } }), { global: { plugins: plugins() } })
    wrapper.unmount()
    await useCapabilitiesStore().load()
    await flushPromises()
    expect(FakeSocket.all).toHaveLength(0)
  })

  it('opens one socket when shown again while the first is still being opened', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    rhizome.state.features = ['feed_events']
    rhizome.signIn('alice')
    await useSessionStore().init()
    vi.spyOn(useFeedStore(), 'checkNew').mockResolvedValue()
    const wrapper = mount(defineComponent({ setup () { useFeedListener(); return () => h('div') } }), { global: { plugins: plugins() } })
    setHidden(false)
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    await flushPromises()
    // Shown again with the socket up: still the one.
    setHidden(false)
    await flushPromises()
    expect(FakeSocket.all).toHaveLength(1)
    wrapper.unmount()
  })

  it('makes no check, and no reconnect, that falls due while the page is hidden before it hears so', async () => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const { wrapper, check } = await listen({ features: ['feed_events'] })
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    const [socket] = FakeSocket.all
    socket.open()
    expect(check).toHaveBeenCalledTimes(1)
    socket.onmessage({ data: '{"type":"changed"}' })
    hidden = true
    await vi.advanceTimersByTimeAsync(1000)
    expect(check).toHaveBeenCalledTimes(1)
    socket.close()
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(check).toHaveBeenCalledTimes(1)
    expect(FakeSocket.all).toHaveLength(1)
    wrapper.unmount()
  })

  it('tells another page of new thoughts instead of checking the feed', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const checkNew = vi.spyOn(useFeedStore(), 'checkNew').mockResolvedValue()
    const onChange = vi.fn()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const wrapper = mount(defineComponent({ setup () { useFeedListener(onChange); return () => h('div') } }), { global: { plugins: plugins() } })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(checkNew).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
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

async function listen ({ features = [] } = {}) {
  rhizome.state.features = features
  rhizome.signIn('alice')
  await useSessionStore().init()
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

    socket.onmessage({ data: '{"type":"thought"}' })
    socket.onmessage({ data: '{"type":"thought"}' })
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
})

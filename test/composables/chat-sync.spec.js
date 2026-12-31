import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { ACTIVITY, CHAT, useNodeEventsStore } from 'src/stores/node-events.js'
import { POLL_MS, SAFETY_MS, useChatSync } from 'src/composables/chat-sync.js'

let hidden = false
beforeEach(() => {
  atNodeOrigin()
  hidden = false
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
})
afterEach(async () => {
  vi.useRealTimers()
  delete document.visibilityState
  await resetApp()
})

function sync ({ tells = false, connected = false } = {}) {
  const chat = reactive({ refresh: vi.fn(), tellsChanges: tells, running: false })
  const editing = ref(false)
  const events = useNodeEventsStore()
  let listener
  const stop = vi.fn()
  vi.spyOn(events, 'listen').mockImplementation((given) => { listener = given; return stop })
  vi.spyOn(events, 'connected').mockImplementation(() => connected)
  const wrapper = mount(defineComponent({ setup () { useChatSync(chat, { held: () => editing.value }); return () => h('div') } }), { global: { plugins: plugins() } })
  expect(chat.refresh).toHaveBeenCalledTimes(1)
  chat.refresh.mockClear()
  return { chat, editing, wrapper, stop, listener }
}
const setHidden = (value) => {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useChatSync', () => {
  it('checks when the node says the chat changed, and not for thoughts or notifications', () => {
    const { chat, listener } = sync({ tells: true, connected: true })
    listener.onEvent('changed')
    listener.onEvent(ACTIVITY)
    expect(chat.refresh).not.toHaveBeenCalled()
    listener.onEvent(CHAT)
    expect(chat.refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(POLL_MS * 2)
    expect(chat.refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(SAFETY_MS)
    expect(chat.refresh).toHaveBeenCalledTimes(2)
  })

  it('listens to the events of the conversation\'s own server, where given', () => {
    const chat = reactive({ refresh: vi.fn(), tellsChanges: true, running: false })
    let listener
    const events = { listen: (given) => { listener = given; return () => {} }, connected: () => true }
    const node = vi.spyOn(useNodeEventsStore(), 'listen')
    mount(defineComponent({ setup () { useChatSync(chat, { events }); return () => h('div') } }), { global: { plugins: plugins() } })
    listener.onEvent(CHAT)
    expect(chat.refresh).toHaveBeenCalledTimes(2)
    expect(node).not.toHaveBeenCalled()
  })

  it('checks on a timer where nothing says so, only while visible', () => {
    const { chat, wrapper, stop } = sync({ connected: true })
    vi.advanceTimersByTime(POLL_MS)
    expect(chat.refresh).toHaveBeenCalledTimes(1)
    setHidden(true)
    vi.advanceTimersByTime(POLL_MS * 4)
    expect(chat.refresh).toHaveBeenCalledTimes(1)
    setHidden(false)
    expect(chat.refresh).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    vi.advanceTimersByTime(POLL_MS * 4)
    expect(chat.refresh).toHaveBeenCalledTimes(2)
    expect(stop).toHaveBeenCalled()
  })

  it('leaves a message being edited alone, and checks once that ends, or an answer does', async () => {
    const { chat, editing, listener } = sync({ tells: true, connected: true })
    editing.value = true
    await flushPromises()
    listener.onEvent(CHAT)
    expect(chat.refresh).not.toHaveBeenCalled()
    editing.value = false
    await flushPromises()
    expect(chat.refresh).toHaveBeenCalledTimes(1)
    chat.running = true
    await flushPromises()
    chat.running = false
    await flushPromises()
    expect(chat.refresh).toHaveBeenCalledTimes(2)
  })
})

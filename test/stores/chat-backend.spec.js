import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { createChatStore, useChatStore } from 'src/stores/chat.js'
import { createDocumentsStore, useChatDocumentsStore } from 'src/stores/chat-documents.js'

/** A server for one agent, answering under the chat client's method names. */
function fakeBackend () {
  let history = { speaker_id: 'spk-alice', revision: 0, messages: [] }
  return {
    chatHistory: vi.fn(async () => history),
    saveChatHistory: vi.fn(async ({ speaker_id, revision, messages }) => {
      history = { speaker_id, revision: revision + 1, messages }
      return { revision: history.revision }
    }),
    chatRuns: vi.fn(async () => ({ features: [] })),
    chatRun: vi.fn(async () => ({ run_id: 'run-1' })),
    chatStatus: vi.fn(async () => ({ status: 'completed', result: { response: 'Noted.' } })),
    stakeQueue: vi.fn(async () => ({ conversation_id: 'c', review: true, entries: [] })),
    chatDocuments: vi.fn(async () => ({ documents: [{ id: 'd1', name: 'labs.pdf' }] }))
  }
}

class FakeSocket {
  static all = []
  constructor (url) { this.url = url; FakeSocket.all.push(this) }
  close () {}
  say (event) { this.onmessage({ data: JSON.stringify(event) }) }
}

const PREFIX = '/apps/self-health/ws/nurse/'
let count = 0
/** A chat store of its own for each test (Pinia keeps them by id). */
const chatWith = (api) => createChatStore(`test-chat-${count++}`, { api: () => api, socketPath: PREFIX })()

beforeEach(() => {
  atNodeOrigin()
  FakeSocket.all = []
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await resetApp()
})

describe('a chat store with its own backend', () => {
  it('talks to that backend, over its own socket, apart from the chat with Iris', async () => {
    const api = fakeBackend()
    const chat = chatWith(api)
    await chat.load()
    const sent = chat.send('Slept well')
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    expect(FakeSocket.all[0].url).toBe('ws://node.test/apps/self-health/ws/nurse/run-1')
    FakeSocket.all[0].say({ type: 'completed', result: { response: 'Noted.' } })
    await sent
    expect(api.chatRun).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Slept well', history: [] }), expect.any(Function))
    expect(chat.messages.map((m) => m.content)).toEqual(['Slept well', 'Noted.'])
    expect(useChatStore().messages).toEqual([])
  })

  it('drops the answer to a run the session ended during', async () => {
    const api = fakeBackend()
    const chat = chatWith(api)
    await chat.load()
    const sent = chat.send('Slept well')
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    chat.reset()
    FakeSocket.all[0].say({ type: 'completed', result: { response: 'Noted.' } })
    await sent
    expect(chat.messages).toEqual([])
    expect(chat.running).toBe(false)
  })
})

describe('a documents store with its own backend', () => {
  it('keeps its documents apart from those given to Iris', async () => {
    const api = fakeBackend()
    const documents = createDocumentsStore('test-documents', { api: () => api })()
    await documents.load()
    expect(documents.documents.map((d) => d.name)).toEqual(['labs.pdf'])
    expect(useChatDocumentsStore().documents).toEqual([])
  })
})

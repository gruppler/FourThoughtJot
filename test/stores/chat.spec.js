import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { useChatStore } from 'src/stores/chat.js'

beforeEach(() => {
  atNodeOrigin()
  vi.stubGlobal('WebSocket', undefined)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await resetApp()
})

async function signedIn (login = 'alice') {
  rhizome.signIn(login)
  await useSessionStore().init()
  const chat = useChatStore()
  await chat.load()
  return chat
}

function requestsTo (method, path) {
  const seen = []
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url)
    if (request.method === method && url.pathname.startsWith(path)) {
      seen.push(method === 'GET' ? url.pathname : await request.clone().json())
    }
  })
  return seen
}

/** A WebSocket stand-in: `sockets` holds each one opened, `emit` sends it a frame. */
function fakeSockets () {
  const sockets = []
  class FakeSocket {
    constructor (url) {
      this.url = url
      this.closed = false
      sockets.push(this)
    }

    emit (event) { this.onmessage?.({ data: JSON.stringify(event) }) }
    close () { this.closed = true }
  }
  vi.stubGlobal('WebSocket', FakeSocket)
  return sockets
}

describe('useChatStore', () => {
  it('loads the speaker\'s conversation', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 3, messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] }
    const chat = await signedIn()
    expect(chat.loaded).toBe(true)
    expect(chat.revision).toBe(3)
    expect(chat.messages).toEqual([{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }])
  })

  it('saves the message, runs it with the earlier history, then saves the answer', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Before' }, { role: 'assistant', content: 'Reply' }] }
    const chat = await signedIn()
    const puts = requestsTo('PUT', '/api/chat/history')
    const runs = requestsTo('POST', '/api/chat/run')
    expect(await chat.send('  Now?  ')).toBe(true)
    expect(runs).toEqual([{ prompt: 'Now?', max_steps: 4, agent_kwargs: { history: [{ role: 'user', content: 'Before' }, { role: 'assistant', content: 'Reply' }], confirm_stakes: true } }])
    expect(puts.map((p) => [p.revision, p.messages.length, p.completed_run_id])).toEqual([[1, 3, undefined], [2, 4, expect.any(String)]])
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'You said: Now?' })
    expect(rhizome.state.chats['spk-alice'].revision).toBe(3)
    expect(chat.running).toBe(false)
    expect(chat.error).toBeNull()
  })

  it('ignores an empty message, and a second one while running', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    expect(await chat.send('   ')).toBe(false)
    chat.send('First')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(await chat.send('Second')).toBe(false)
    chat.reset()
  })

  it('polls the run status until it completes', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    const polls = requestsTo('GET', '/api/chat/status/')
    const sent = chat.send('Slow one')
    await vi.waitFor(() => expect(polls.length).toBeGreaterThan(0))
    expect(chat.running).toBe(true)
    const [run] = Object.values(rhizome.state.chatRuns)
    Object.assign(run, { status: 'completed', result: { response: 'Done' } })
    await sent
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'Done' })
  })

  it('follows the run over the websocket, listing its tool steps', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    const sent = chat.send('Look it up')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    expect(sockets[0].url).toMatch(/^ws:\/\/node\.test\/ws\/chat\/run1/)
    sockets[0].emit({ type: 'tool_call', tool: 'fourthought_read', description: 'Reading thoughts' })
    sockets[0].emit({ type: 'tool_result', tool: 'fourthought_read', result: '3 thoughts' })
    expect(chat.steps).toEqual([{ tool: 'fourthought_read', description: 'Reading thoughts', result: '3 thoughts' }])
    sockets[0].emit({ type: 'completed', result: { response: '**Found** them' } })
    await sent
    expect(sockets[0].closed).toBe(true)
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: '**Found** them' })
  })

  it('shows the answer and the thinking as they are written, and saves the thinking with the answer', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['thinking', 'response_stream']
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Before' }, { role: 'assistant', content: 'Reply', thinking: 'Earlier' }] }
    const sockets = fakeSockets()
    const chat = await signedIn()
    useSettingsStore().thinkFirst = true
    const sent = chat.send('How many trees?')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'reasoning_delta', delta: 'Count ' })
    sockets[0].emit({ type: 'reasoning_delta', delta: 'them.' })
    sockets[0].emit({ type: 'response_phase_start' })
    sockets[0].emit({ type: 'content_delta', delta: 'Three ' })
    sockets[0].emit({ type: 'content_delta', delta: 'trees' })
    expect([chat.thinking, chat.streaming]).toEqual(['Count them.', 'Three trees'])
    sockets[0].emit({ type: 'completed', result: { response: 'Three trees.' } })
    await sent
    // The model reads what was said, and is asked to think first.
    expect(rhizome.state.runKwargs.at(-1)).toEqual({
      history: [{ role: 'user', content: 'Before' }, { role: 'assistant', content: 'Reply' }], confirm_stakes: true, enable_thinking: true })
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'Three trees.', thinking: 'Count them.' })
    expect([chat.thinking, chat.streaming]).toEqual(['', ''])
  })

  it('neither asks a node without thinking to think nor saves thinking there', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    useSettingsStore().thinkFirst = true
    const sent = chat.send('Hello')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'reasoning_delta', delta: 'Hmm.' })
    sockets[0].emit({ type: 'completed', result: { response: 'Hi.' } })
    await sent
    expect(chat.thinks).toBe(false)
    expect(rhizome.state.runKwargs.at(-1)).not.toHaveProperty('enable_thinking')
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'Hi.' })
  })

  it('falls back to polling when the socket drops', async () => {
    const sockets = fakeSockets()
    const chat = await signedIn()
    const sent = chat.send('Hello')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].onclose()
    await sent
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'You said: Hello' })
  })

  it('keeps the message after a failed run, and retries it', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    const sent = chat.send('Fail me')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    Object.assign(Object.values(rhizome.state.chatRuns)[0], { status: 'failed', error: 'model unavailable' })
    await sent
    expect(chat.error).toMatchObject({ kind: 'server', message: 'model unavailable' })
    expect(chat.messages).toEqual([{ role: 'user', content: 'Fail me' }])
    rhizome.state.chatAnswer = (prompt) => `Second try: ${prompt}`
    await chat.retry()
    expect(chat.error).toBeNull()
    expect(chat.messages).toEqual([{ role: 'user', content: 'Fail me' }, { role: 'assistant', content: 'Second try: Fail me' }])
    expect(Object.values(rhizome.state.chatRuns)[1].history).toEqual([])
  })

  it('reloads and reports a conversation changed in another tab', async () => {
    const chat = await signedIn()
    rhizome.state.chats['spk-alice'] = { revision: 5, messages: [{ role: 'user', content: 'Elsewhere' }] }
    expect(await chat.send('Here')).toBe(false)
    expect(chat.error).toMatchObject({ kind: 'conflict' })
    expect(chat.messages).toEqual([{ role: 'user', content: 'Elsewhere' }])
    expect(chat.revision).toBe(5)
    expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(0)
  })

  it('reports a forbidden run', async () => {
    server.use(...rhizome({ 'POST /api/chat/run': () => HttpResponse.json({ error: 'use_paid_models is not enabled for this account' }, { status: 403 }) }))
    const chat = await signedIn()
    await chat.send('Hi')
    expect(chat.error).toMatchObject({ kind: 'forbidden' })
  })

  it('clears the conversation on the node', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 2, messages: [{ role: 'user', content: 'Old' }] }
    const chat = await signedIn()
    expect(await chat.clear()).toBe(true)
    expect(chat.messages).toEqual([])
    expect(rhizome.state.chats['spk-alice']).toEqual({ revision: 3, messages: [] })
  })

  it('drops an answer that arrives after a reset', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    const sent = chat.send('Hi')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    chat.reset()
    Object.assign(Object.values(rhizome.state.chatRuns)[0], { status: 'completed', result: { response: 'Late' } })
    await sent
    expect(chat.messages).toEqual([])
    expect(chat.loaded).toBe(false)
  })
})

describe('discuss', () => {
  it('prepares the thread, saves its prompt, then runs with the preparation token', async () => {
    const chat = await signedIn()
    const runs = requestsTo('POST', '/api/chat/run')
    expect(await chat.discuss(1)).toBe(true)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ prompt: 'Integrate [this thread](/fourthought?thought=1).', agent_kwargs: { history: [] } })
    expect(runs[0].preparation_token).toMatch(/^a+1$/)
    expect(chat.messages).toEqual([
      { role: 'user', content: 'Integrate [this thread](/fourthought?thought=1).' },
      { role: 'assistant', content: 'You said: Integrate [this thread](/fourthought?thought=1).' }
    ])
    expect(chat.error).toBeNull()
  })

  it('names the peer of a peer\'s thread', async () => {
    const chat = await signedIn()
    await chat.discuss('fourthought:stake:x', 'peer-1')
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(chat.messages[0].content).toBe('Integrate [this thread](/fourthought?thought=fourthought%3Astake%3Ax&node=peer-1).')
  })

  it('keeps the conversation and reports why when the node refuses the thread', async () => {
    const chat = await signedIn()
    expect(await chat.discuss(404)).toBe(false)
    expect(chat.running).toBe(false)
    expect(chat.messages).toEqual([])
    expect(chat.error).toMatchObject({ status: 404 })
  })

  it('reloads after another tab changed the conversation', async () => {
    const chat = await signedIn()
    rhizome.state.chats['spk-alice'] = { revision: 3, messages: [{ role: 'user', content: 'elsewhere' }] }
    expect(await chat.discuss(1)).toBe(false)
    expect(chat.error).toMatchObject({ status: 409 })
    expect(chat.revision).toBe(3)
    expect(chat.messages).toEqual([{ role: 'user', content: 'elsewhere' }])
  })
})

describe('stopping a run', () => {
  it('cancels it on a node with run_cancel, and drops its answer', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['run_cancel']
    const chat = await signedIn()
    fakeSockets()
    chat.send('Oops')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(await chat.stop()).toBe('Oops')
    const [run] = Object.values(rhizome.state.chatRuns)
    await vi.waitFor(() => expect(run.status).toBe('cancelled'))
    expect(chat.messages).toEqual([])
  })

  it('only stops waiting on a node without it', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    fakeSockets()
    const cancels = requestsTo('POST', '/api/chat/cancel')
    chat.send('Oops')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(await chat.stop()).toBe('Oops')
    expect(cancels).toEqual([])
    expect(Object.values(rhizome.state.chatRuns)[0].status).toBe('in_progress')
  })
})

describe('stake proposals', () => {
  it("shows each one as the run proposes it, then the node's list once it ends", async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['stake_confirmation']
    const sockets = fakeSockets()
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.confirmsStakes).toBe(true))
    const sent = chat.send('Stake that')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    const proposed = { id: 'p1', author: 'agent', thought: 'A thought.', type: 'statement', verity: 0.6, valence: 0 }
    sockets[0].emit({ type: 'stake_proposed', proposal: proposed })
    sockets[0].emit({ type: 'stake_proposed', proposal: proposed })
    expect(chat.proposals).toEqual([proposed])
    rhizome.state.proposals.push({ ...proposed, owner: 'spk-alice', status: 'pending' })
    sockets[0].emit({ type: 'completed', result: { response: 'Proposed one stake.', proposals: [proposed] } })
    await sent
    await vi.waitFor(() => expect(chat.proposals).toEqual([{ ...proposed, status: 'pending' }]))
  })

  it("tells the node the Speaker's edits to waiting proposals before Iris answers, so she revises what they see", async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(
      { id: 'p1', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'One.', type: 'statement', reply_to: null, references: [] },
      { id: 'p2', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'Two.', type: 'statement', reply_to: null, references: [], speaker_edits: { thought: 'Two, edited.' } },
      { id: 'p3', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'Three.', type: 'statement', reply_to: null, references: [] })
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(3))
    const { keepEdits } = await import('src/utils/proposal-edits.js')
    keepEdits('p1', { thought: 'One, edited.', tier: 'global' }, true)
    const order = []
    server.events.on('request:start', ({ request }) => {
      const path = new URL(request.url).pathname
      if (request.method === 'POST' && (path.startsWith('/api/chat/proposals/') || path === '/api/chat/run')) order.push(path)
    })
    const edits = requestsTo('POST', '/api/chat/proposals/')
    await chat.send('Make the first one shorter')
    // p1's edits go; p2's, undone here, are cleared; p3 has none either way.
    expect(edits).toEqual([{ action: 'edit', edits: { thought: 'One, edited.', tier: 'global' } }, { action: 'edit', edits: {} }])
    expect(order.at(-1)).toBe('/api/chat/run')
    expect(rhizome.state.proposals[0].speaker_edits).toEqual({ thought: 'One, edited.', tier: 'global' })
  })

  it('still answers when the node cannot keep edits', async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push({ id: 'p1', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'One.', type: 'statement', reply_to: null, references: [] })
    rhizome.state.proposalEditsUnsupported = true
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(1))
    const { keepEdits, keptEdits } = await import('src/utils/proposal-edits.js')
    keepEdits('p1', { thought: 'One, edited.' }, false)
    expect(await chat.send('Hello')).toBe(true)
    expect(keptEdits('p1').edits).toEqual({ thought: 'One, edited.' })
  })

  it('follows Iris revising and withdrawing proposals as she answers', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['stake_confirmation']
    const sockets = fakeSockets()
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.confirmsStakes).toBe(true))
    chat.send('Stake these')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    const one = { id: 'p1', author: 'agent', thought: 'One.', type: 'statement', verity: 0.6, valence: 0 }
    const two = { id: 'p2', author: 'agent', thought: 'Two.', type: 'statement', verity: 0.6, valence: 0, reply_to: 'proposal:p1' }
    sockets[0].emit({ type: 'stake_proposed', proposal: one })
    sockets[0].emit({ type: 'stake_proposed', proposal: two })
    expect(chat.proposalTree.map(({ proposal, depth }) => [proposal.id, depth])).toEqual([['p1', 0], ['p2', 1]])
    sockets[0].emit({ type: 'proposal_revised', proposal: { ...one, thought: 'One, better.' } })
    expect(chat.proposals.map((p) => p.thought)).toEqual(['One, better.', 'Two.'])
    sockets[0].emit({ type: 'proposal_withdrawn', id: 'p1' })
    expect(chat.proposals.map((p) => p.id)).toEqual(['p2'])
    // Its parent gone, the reply stands on its own.
    expect(chat.proposalTree.map(({ depth }) => depth)).toEqual([0])
  })

  it('keeps a proposal the node holds back for its parent, with the reason', async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(
      { id: 'p1', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'A.', type: 'statement', reply_to: null, references: [] },
      { id: 'p2', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'B.', type: 'statement', reply_to: 'proposal:p1', references: [] })
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(2))
    expect(await chat.stakeProposal('p2')).toBeNull()
    expect(chat.proposals.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(chat.proposalErrors.p2).toBe('Stake the proposal it replies to first')
    // Staking the parent links the reply to the new stake.
    const entry = await chat.stakeProposal('p1')
    await vi.waitFor(() => expect(chat.proposals[0].reply_to).toBe(entry.id))
  })

  it("drops one staked or discarded elsewhere, and knows a node that doesn't ask", async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push({ id: 'p1', owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'A.', type: 'statement' })
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(1))
    rhizome.state.proposals[0].status = 'staked'
    expect(await chat.stakeProposal('p1')).toBeNull()
    expect(chat.proposals).toEqual([])
    expect(chat.proposalErrors).toEqual({})
    chat.reset()
    rhizome.state.features = null
    await chat.load()
    await vi.waitFor(() => expect(chat.confirmsStakes).toBe(false))
  })
})


describe('retry, edit and delete', () => {
  const said = (text) => [{ role: 'user', content: text }, { role: 'assistant', content: `You said: ${text}` }]

  async function talked (...texts) {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: texts.flatMap(said) }
    const chat = await signedIn()
    await chat.load()
    return chat
  }

  it('answers a question again, dropping that answer and what followed', async () => {
    const chat = await talked('One', 'Two')
    rhizome.state.chatAnswer = (prompt) => `Again: ${prompt}`
    const runs = requestsTo('POST', '/api/chat/run')
    expect(await chat.regenerate(1)).toBe(true)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(runs[0]).toMatchObject({ prompt: 'One', agent_kwargs: { history: [] } })
    // A node without `answer_versions` keeps only the new one.
    expect(chat.messages).toEqual([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'Again: One' }])
    expect(rhizome.state.chats['spk-alice'].messages).toEqual(chat.messages)
    // Only an answer that follows a question.
    expect(await chat.regenerate(0)).toBe(false)
  })

  it('keeps every answer to a question, and shows any of them in its place', async () => {
    rhizome.state.features = ['answer_versions', 'thinking']
    const chat = await talked('One')
    chat.messages[1].thinking = 'Hm.'
    rhizome.state.chatAnswer = (prompt) => `Again: ${prompt}`
    await chat.regenerate(1)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    rhizome.state.chatAnswer = (prompt) => `Third: ${prompt}`
    await chat.regenerate(1)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(chat.messages[1].versions.map((v) => v.content)).toEqual(['You said: One', 'Again: One', 'Third: One'])
    expect(chat.messages[1].versions[0].thinking).toBe('Hm.')
    expect(await chat.showVersion(1, 0)).toBe(true)
    expect(chat.messages[1]).toMatchObject({ content: 'You said: One', thinking: 'Hm.' })
    expect(chat.messages[1].versions).toHaveLength(3)
    await chat.showVersion(1, 2)
    expect(chat.messages[1].content).toBe('Third: One')
    expect(chat.messages[1].thinking).toBeUndefined()
    expect(rhizome.state.chats['spk-alice'].messages).toEqual(chat.messages)
    // The model reads only what was said.
    const runs = requestsTo('POST', '/api/chat/run')
    await chat.send('Two')
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(runs[0].agent_kwargs.history).toEqual([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'Third: One' }])
  })

  describe('with proposals set aside with their answer', () => {
    const proposal = (id, run_id, fields = {}) =>
      ({ id, run_id, owner: 'spk-alice', status: 'pending', author: 'agent', thought: `${id}.`, type: 'statement', reply_to: null, references: [], ...fields })
    const waiting = (chat) => chat.proposals.map((p) => p.id).sort()

    async function answered () {
      rhizome.state.features = ['answer_versions', 'stake_confirmation', 'proposal_set_aside']
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'One' }, { role: 'assistant', content: 'First.', run_id: 'r-old' }] }
      rhizome.state.proposals.push(proposal('a', 'r-old'), proposal('b', 'r-old', { reply_to: 'proposal:a' }), proposal('z', 'r-other'))
      const chat = await signedIn()
      await chat.load()
      await vi.waitFor(() => expect(waiting(chat)).toEqual(['a', 'b', 'z']))
      return chat
    }

    it('sets them aside when answering again, and swaps them as the answer shown changes', async () => {
      const chat = await answered()
      rhizome.state.chatAnswer = (prompt) => `Again: ${prompt}`
      const asides = requestsTo('POST', '/api/chat/proposal-runs')
      await chat.regenerate(1)
      // Gone before the new run starts, so Iris does not read them as waiting.
      expect(asides[0]).toEqual({ show: null, aside: ['r-old'] })
      await vi.waitFor(() => expect(chat.running).toBe(false))
      expect(waiting(chat)).toEqual(['z'])
      const fresh = chat.messages[1].run_id
      expect(fresh).toBeTruthy()
      expect(chat.messages[1].versions.map((v) => v.run_id)).toEqual(['r-old', fresh])
      expect(rhizome.state.chats['spk-alice'].messages[1].run_id).toBe(fresh)
      rhizome.state.proposals.push(proposal('n', fresh))
      await chat.loadProposals()

      await chat.showVersion(1, 0)
      expect(chat.messages[1].run_id).toBe('r-old')
      expect(waiting(chat)).toEqual(['a', 'b', 'z'])
      // Set aside together, their link to each other came back with them.
      expect(chat.proposals.find((p) => p.id === 'b').reply_to).toBe('proposal:a')
      await chat.showVersion(1, 1)
      expect(waiting(chat)).toEqual(['n', 'z'])
    })

    it('brings them back when answering again fails', async () => {
      const chat = await answered()
      rhizome.state.chatAnswer = null
      await chat.regenerate(1)
      await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
      expect(waiting(chat)).toEqual(['z'])
      Object.values(rhizome.state.chatRuns)[0].status = 'failed'
      await vi.waitFor(() => expect(chat.running).toBe(false))
      await vi.waitFor(() => expect(waiting(chat)).toEqual(['a', 'b', 'z']))
      expect(chat.messages[1]).toMatchObject({ content: 'First.', run_id: 'r-old' })
    })

    it('deletes only the version shown, and its proposals with it, until undone', async () => {
      const chat = await answered()
      rhizome.state.chatAnswer = (prompt) => `Again: ${prompt}`
      await chat.regenerate(1)
      await vi.waitFor(() => expect(chat.running).toBe(false))
      const fresh = chat.messages[1].run_id
      rhizome.state.proposals.push(proposal('n', fresh))
      await chat.showVersion(1, 0)
      expect(waiting(chat)).toEqual(['a', 'b', 'z'])

      expect(await chat.remove(1)).toBe(true)
      // The other version stays, shown in its place, with its proposals.
      expect(chat.messages).toHaveLength(2)
      expect(chat.messages[1]).toMatchObject({ content: 'Again: One', run_id: fresh })
      expect(chat.messages[1].versions.map((v) => v.run_id)).toEqual([fresh])
      expect(waiting(chat)).toEqual(['n', 'z'])

      await chat.undoRemove()
      expect(chat.messages[1]).toMatchObject({ content: 'First.', run_id: 'r-old' })
      expect(chat.messages[1].versions).toHaveLength(2)
      expect(waiting(chat)).toEqual(['a', 'b', 'z'])
    })

    it('sets aside what a deleted answer proposed, and brings it back with Undo', async () => {
      const chat = await answered()
      expect(await chat.remove(0)).toBe(true)
      expect(chat.messages).toEqual([])
      expect(waiting(chat)).toEqual(['z'])
      await chat.undoRemove()
      expect(chat.messages).toHaveLength(2)
      expect(waiting(chat)).toEqual(['a', 'b', 'z'])
    })

    it('keeps no run on a node that cannot set proposals aside', async () => {
      rhizome.state.features = ['answer_versions', 'stake_confirmation']
      const chat = await talked('One')
      const asides = requestsTo('POST', '/api/chat/proposal-runs')
      rhizome.state.chatAnswer = (prompt) => `Again: ${prompt}`
      await chat.regenerate(1)
      await vi.waitFor(() => expect(chat.running).toBe(false))
      expect(chat.messages[1].run_id).toBeUndefined()
      expect(chat.messages[1].versions.every((v) => !('run_id' in v))).toBe(true)
      expect(asides).toHaveLength(0)
    })
  })

  it('asks for a different answer with a hint the conversation does not keep', async () => {
    const chat = await talked('One')
    const runs = requestsTo('POST', '/api/chat/run')
    await chat.regenerate(1, 'Answer again, more concisely.')
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(runs[0].prompt).toBe('One\n\n(Answer again, more concisely.)')
    expect(chat.messages[0]).toEqual({ role: 'user', content: 'One' })
  })

  it('puts the answer back when answering again fails', async () => {
    rhizome.state.features = ['answer_versions']
    const chat = await talked('One')
    rhizome.state.chatAnswer = null
    await chat.regenerate(1)
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    Object.values(rhizome.state.chatRuns)[0].status = 'failed'
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(chat.error).toBeTruthy()
    expect(chat.messages).toEqual(said('One'))
    expect(rhizome.state.chats['spk-alice'].messages).toEqual(said('One'))
  })

  it('asks the node to prepare a thread again when retrying its integration', async () => {
    const chat = await signedIn()
    await chat.discuss('fourthought:stake:x', 'peer-1')
    await vi.waitFor(() => expect(chat.running).toBe(false))
    const runs = requestsTo('POST', '/api/chat/run')
    expect(await chat.regenerate(1)).toBe(true)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(runs[0].preparation_token).toBeTruthy()
    expect(chat.messages).toHaveLength(2)
    expect(chat.messages[0].content).toBe('Integrate [this thread](/fourthought?thought=fourthought%3Astake%3Ax&node=peer-1).')
  })

  it('sends an edited question in place of the old one, keeping its thoughts', async () => {
    const chat = await talked('One', 'Two')
    const withThought = `Three\n\nThoughts I'm referring to:\n- [#7](/fourthought?thought=7) (question): "Why?"`
    rhizome.state.chats['spk-alice'].messages[2].content = withThought
    await chat.load()
    expect(await chat.edit(2, 'Four')).toBe(true)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    const asked = `Four\n\nThoughts I'm referring to:\n- [#7](/fourthought?thought=7) (question): "Why?"`
    expect(chat.messages).toEqual([...said('One'), { role: 'user', content: asked }, { role: 'assistant', content: `You said: ${asked}` }])
    expect(await chat.edit(1, 'Not mine')).toBe(false)
    expect(await chat.edit(0, '  ')).toBe(false)
  })

  it('deletes a question with its answer, or an answer alone, and undoes it', async () => {
    const chat = await talked('One', 'Two')
    expect(await chat.remove(0)).toBe(true)
    expect(chat.messages).toEqual(said('Two'))
    expect(await chat.undoRemove()).toBe(true)
    expect(chat.messages).toEqual([...said('One'), ...said('Two')])
    expect(chat.removed).toBeNull()
    expect(await chat.remove(3)).toBe(true)
    expect(chat.messages).toEqual([...said('One'), { role: 'user', content: 'Two' }])
    expect(rhizome.state.chats['spk-alice'].messages).toEqual(chat.messages)
    // Sending moves on: there is nothing to undo.
    await chat.send('Three')
    expect(chat.removed).toBeNull()
    expect(await chat.undoRemove()).toBe(false)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { threadRequest, useChatStore } from 'src/stores/chat.js'
import { keepEdits, keptEdits } from 'src/utils/proposal-edits.js'

// A polled run's status is read again a second later (POLL_MS in the store),
// so a run failed after its first read settles past waitFor's default second.
const afterPoll = { timeout: 3000 }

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
    expect(await chat.send(undefined)).toBe(false)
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

  it('takes the edits the node says it kept, if it says', async () => {
    rhizome.state.features = ['stake_confirmation']
    for (const id of ['p1', 'p2']) rhizome.state.proposals.push({ id, owner: 'spk-alice', status: 'pending', author: 'agent', thought: 'One.', type: 'statement', reply_to: null, references: [] })
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(2))
    const { keepEdits } = await import('src/utils/proposal-edits.js')
    keepEdits('p1', { tier: 'global' }, false)
    keepEdits('p2', { tier: 'global' }, false)
    vi.spyOn(useRhizome(), 'noteProposalEdits').mockResolvedValueOnce({ proposal: { id: 'p1' } }).mockResolvedValueOnce({})
    const noted = []
    const stop = chat.$subscribe(() => noted.push(chat.proposals.map((p) => p.speaker_edits)), { flush: 'sync' })
    await chat.send('Hello')
    stop()
    expect(noted).toContainEqual([{}, undefined])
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
      await vi.waitFor(() => expect(chat.running).toBe(false), afterPoll)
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
    await vi.waitFor(() => expect(chat.running).toBe(false), afterPoll)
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

const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

/** Holds the answer to `route` until `release()`; `release` is set once the request arrives. */
function held (route, answer) {
  const gate = {}
  server.use(...rhizome({
    [route]: (info) => new Promise((resolve) => {
      gate.release = () => resolve(answer(info))
    })
  }))
  return gate
}

const arrived = (gate) => vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))

/** The paths of the `method` requests made under `path`. */
function pathsTo (method, path) {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (request.method === method && url.pathname.startsWith(path)) seen.push(url.pathname)
  })
  return seen
}

const proposal = (id, fields = {}) =>
  ({ id, owner: 'spk-alice', status: 'pending', author: 'agent', thought: `${id}.`, type: 'statement', verity: 0.6, valence: 0, reply_to: null, references: [], ...fields })

describe('threadRequest', () => {
  it('reads a bare stake id as its stake, a thread without a node as this node\'s, and nothing else', () => {
    expect(threadRequest('Integrate [this thread](/fourthought?thought=12345678-abcd-abcd-abcd-1234567890ab:2).'))
      .toEqual({ id: 'fourthought:stake:12345678-abcd-abcd-abcd-1234567890ab:2', peerId: null })
    expect(threadRequest('Integrate [this thread](/fourthought?thought=9).')).toEqual({ id: '9', peerId: null })
    expect(threadRequest(undefined)).toBeNull()
  })
})

describe('loading and saving', () => {
  it('ends the session when the node no longer knows the speaker', async () => {
    fail('GET /api/chat/history', 401, 'authentication required')
    const chat = await signedIn()
    expect(useSessionStore().status).toBe('anonymous')
    expect(chat.error).toMatchObject({ kind: 'auth', status: 401 })
    expect([chat.loaded, chat.loading]).toEqual([false, false])
  })

  it('reads a conversation the node sends without messages, revision or speaker as an empty one of this speaker', async () => {
    server.use(...rhizome({ 'GET /api/chat/history': () => HttpResponse.json({}) }))
    const chat = await signedIn()
    expect([chat.messages, chat.revision, chat.loaded]).toEqual([[], 0, true])
    const puts = requestsTo('PUT', '/api/chat/history')
    expect(await chat.clear()).toBe(true)
    expect(puts[0]).toMatchObject({ speaker_id: 'spk-alice', revision: 0, messages: [] })
  })

  it('saves as the signed-in speaker at revision 0 before the conversation is loaded', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const chat = useChatStore()
    const puts = requestsTo('PUT', '/api/chat/history')
    expect(await chat.clear()).toBe(true)
    expect(puts).toEqual([{ speaker_id: 'spk-alice', revision: 0, messages: [] }])
  })

  it('drops a conversation, or its failure, that arrives after a reset', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 2, messages: [{ role: 'user', content: 'Old' }] }
    const chat = await signedIn()
    chat.reset()
    const gate = held('GET /api/chat/history', () => HttpResponse.json({ revision: 2, messages: [{ role: 'user', content: 'Old' }] }))
    const loading = chat.load()
    await arrived(gate)
    chat.reset()
    gate.release()
    await loading
    expect([chat.messages, chat.loaded, chat.revision]).toEqual([[], false, null])

    const failing = held('GET /api/chat/history', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const again = chat.load()
    await arrived(failing)
    chat.reset()
    failing.release()
    await again
    expect(chat.error).toBeNull()
  })

  it('keeps the message out and reports why when the node refuses to save it', async () => {
    const chat = await signedIn()
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.send('Hello')).toBe(false)
    expect(chat.error).toMatchObject({ kind: 'server', status: 500, message: 'disk full' })
    expect([chat.messages, chat.running]).toEqual([[], false])
  })

  it('drops a save, or its failure, that settles after a reset', async () => {
    const chat = await signedIn()
    const gate = held('PUT /api/chat/history', () => HttpResponse.json({ speaker_id: 'spk-alice', revision: 1 }))
    const sent = chat.send('Hello')
    await arrived(gate)
    chat.reset()
    gate.release()
    expect(await sent).toBe(false)
    expect([chat.messages, chat.revision]).toEqual([[], null])

    await chat.load()
    const failing = held('PUT /api/chat/history', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const again = chat.send('Hello')
    await arrived(failing)
    chat.reset()
    failing.release()
    expect(await again).toBe(false)
    expect(chat.error).toBeNull()
  })
})

describe('what the node can do', () => {
  it('asks again after the node failed to say', async () => {
    fail('GET /api/chat/runs', 500, 'boom')
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.confirmsStakes).toBe(false))
    expect(chat.thinks).toBe(false)
    server.resetHandlers()
    rhizome.state.features = ['stake_confirmation', 'thinking']
    await chat.loadProposals()
    expect([chat.confirmsStakes, chat.thinks]).toEqual([true, true])
  })

  it('forgets an answer about the node, or its proposals, that arrives after a reset', async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(proposal('p1'))
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(1))
    chat.reset()
    const runs = held('GET /api/chat/runs', () => HttpResponse.json({ runs: [], features: ['stake_confirmation'] }))
    const reading = chat.loadProposals()
    await arrived(runs)
    chat.reset()
    runs.release()
    await reading
    expect([chat.confirmsStakes, chat.thinks]).toEqual([null, null])

    server.resetHandlers()
    const listed = held('GET /api/chat/proposals', () => HttpResponse.json({ proposals: [proposal('p1')] }))
    const again = chat.loadProposals()
    await arrived(listed)
    chat.reset()
    listed.release()
    await again
    expect(chat.proposals).toEqual([])
  })

  it('reads a proposal list the node sends without proposals as none', async () => {
    rhizome.state.features = ['stake_confirmation']
    server.use(...rhizome({ 'GET /api/chat/proposals': () => HttpResponse.json({}) }))
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.confirmsStakes).toBe(true))
    await chat.loadProposals()
    expect(chat.proposals).toEqual([])
  })

  it('ends the session when reading proposals finds the speaker signed out, and lets other failures pass', async () => {
    rhizome.state.features = ['stake_confirmation']
    fail('GET /api/chat/proposals', 500, 'boom')
    const chat = await signedIn()
    await chat.loadProposals()
    expect(useSessionStore().status).toBe('authenticated')
    expect(chat.error).toBeNull()

    fail('GET /api/chat/proposals', 401, 'authentication required')
    const signedOut = held('GET /api/chat/proposals', () => HttpResponse.json({ error: 'authentication required' }, { status: 401 }))
    const late = chat.loadProposals()
    await arrived(signedOut)
    chat.reset()
    signedOut.release()
    await late
    expect(useSessionStore().status).toBe('authenticated')

    fail('GET /api/chat/proposals', 401, 'authentication required')
    await chat.loadProposals()
    expect(useSessionStore().status).toBe('anonymous')
  })
})

describe('following a run', () => {
  it('lists tool steps however the node words them, and ignores frames it cannot read', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    const sent = chat.send('Look')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    const [ws] = sockets
    ws.emit({ type: 'tool_call', tool: 'search' })
    ws.emit({ type: 'tool_result', tool: 'other', result: 'not this one' })
    ws.emit({ type: 'tool_result', tool: 'search' })
    ws.emit({ type: 'tool_result', tool: 'search', result: 'a second result' })
    ws.emit({ type: 'heartbeat' })
    ws.onmessage({ data: 'not json' })
    ws.emit({ type: 'content_delta' })
    ws.emit({ type: 'reasoning_delta' })
    expect(chat.steps).toEqual([{ tool: 'search', description: '', result: '' }])
    expect([chat.streaming, chat.thinking]).toEqual(['', ''])
    // A result without a response is an empty answer, and what follows it is ignored.
    ws.emit({ type: 'completed', result: {} })
    ws.emit({ type: 'completed', result: { response: 'Too late' } })
    ws.onclose()
    await sent
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: '' })
    expect(rhizome.state.chats['spk-alice'].messages).toHaveLength(2)
  })

  it('opens a secure socket on a secure page', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    window.happyDOM.setURL('https://node.test/')
    const sent = chat.send('Hi')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    expect(sockets[0].url).toMatch(/^wss:\/\/node\.test\/ws\/chat\/run1/)
    sockets[0].emit({ type: 'completed', result: { response: 'Hello' } })
    await sent
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'Hello' })
  })

  it('reports a run that fails over the socket, in the node\'s words where it gives them', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    const sent = chat.send('Fail me')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'failed', error: 'quota reached' })
    await sent
    expect(chat.error).toMatchObject({ kind: 'server', message: 'quota reached' })
    expect(sockets[0].closed).toBe(true)
    const retried = chat.retry()
    await vi.waitFor(() => expect(sockets).toHaveLength(2))
    sockets[1].emit({ type: 'failed' })
    await retried
    expect(chat.error).toMatchObject({ kind: 'server', message: 'The run failed' })
    expect(chat.messages).toEqual([{ role: 'user', content: 'Fail me' }])
  })

  it('leaves the message unanswered when the run is cancelled, over the socket or polled', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    const sent = chat.send('Cancel me')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'cancelled' })
    await sent
    expect([chat.messages, chat.error, chat.running]).toEqual([[{ role: 'user', content: 'Cancel me' }], null, false])

    vi.stubGlobal('WebSocket', undefined)
    server.use(...rhizome({ 'GET /api/chat/status/:id': ({ params }) => HttpResponse.json({ run_id: params.id, status: 'cancelled' }) }))
    await chat.retry()
    expect([chat.messages, chat.error, chat.running]).toEqual([[{ role: 'user', content: 'Cancel me' }], null, false])
  })

  it('stops polling a run whose status arrives after a reset', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    const polls = pathsTo('GET', '/api/chat/status/')
    const status = held('GET /api/chat/status/:id', ({ params }) => HttpResponse.json({ run_id: params.id, status: 'in_progress' }))
    const sent = chat.send('Hi')
    await arrived(status)
    chat.reset()
    status.release()
    await sent
    expect(polls).toHaveLength(1)
    expect(chat.running).toBe(false)
  })

  it('drops what a stopped run\'s socket still sends', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    const sent = chat.send('Oops')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    expect(await chat.stop()).toBe('Oops')
    sockets[0].emit({ type: 'content_delta', delta: 'late' })
    await sent
    expect(sockets[0].closed).toBe(true)
    expect([chat.streaming, chat.messages]).toEqual(['', []])
  })

  it('does not poll on for a stopped run whose socket then drops', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const chat = await signedIn()
    const polls = pathsTo('GET', '/api/chat/status/')
    const sent = chat.send('Oops')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    await chat.stop()
    sockets[0].onerror()
    sockets[0].onclose()
    await sent
    expect(polls).toHaveLength(1)
    expect(chat.messages).toEqual([])
  })
})

describe('starting a run', () => {
  it('asks the node whether it thinks before a first run that follows no load', async () => {
    rhizome.state.features = ['thinking']
    rhizome.signIn('alice')
    await useSessionStore().init()
    const chat = useChatStore()
    useSettingsStore().thinkFirst = true
    expect(await chat.send('Hi')).toBe(true)
    expect(chat.thinks).toBe(true)
    expect(rhizome.state.runKwargs.at(-1)).toMatchObject({ enable_thinking: true })
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'You said: Hi' })
  })

  it('starts no run when reset while asking the node what it can do', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const chat = useChatStore()
    const runs = held('GET /api/chat/runs', () => HttpResponse.json({ runs: [] }))
    const sent = chat.send('Hi')
    await arrived(runs)
    chat.reset()
    runs.release()
    expect(await sent).toBe(true)
    expect(rhizome.state.chatRuns).toEqual({})
    expect(chat.running).toBe(false)
  })

  it('cancels a run that starts after a reset', async () => {
    rhizome.state.features = ['run_cancel']
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.thinks).toBe(false))
    rhizome.state.chatRuns['run-held'] = { speaker_id: 'spk-alice', prompt: 'Hi', history: [], status: 'in_progress' }
    const started = held('POST /api/chat/run', () => HttpResponse.json({ run_id: 'run-held', status: 'started' }))
    const sent = chat.send('Hi')
    await arrived(started)
    chat.reset()
    started.release()
    await sent
    await vi.waitFor(() => expect(rhizome.state.chatRuns['run-held'].status).toBe('cancelled'))
  })

  it('saves no answer when reset while asking whether the node keeps runs', async () => {
    let asked = 0
    const runs = {}
    server.use(...rhizome({
      'GET /api/chat/runs': () => {
        if (++asked === 1) return HttpResponse.json({ error: 'boom' }, { status: 500 })
        return new Promise((resolve) => { runs.release = () => resolve(HttpResponse.json({ runs: [], features: ['proposal_set_aside'] })) })
      }
    }))
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.thinks).toBe(false))
    const sent = chat.send('Hi')
    await arrived(runs)
    chat.reset()
    runs.release()
    await sent
    expect(rhizome.state.chats['spk-alice'].messages).toEqual([{ role: 'user', content: 'Hi' }])
  })

  it('reports a failure that does not come from the node as a server error', async () => {
    const chat = await signedIn()
    vi.spyOn(useRhizome(), 'chatRun').mockRejectedValue('socket hang up')
    await chat.send('Hi')
    expect(chat.error).toEqual({ kind: 'server', status: 0, message: 'socket hang up' })
  })

  it('drops a run that fails after a reset', async () => {
    const chat = await signedIn()
    const started = held('POST /api/chat/run', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const sent = chat.send('Hi')
    await arrived(started)
    chat.reset()
    started.release()
    await sent
    expect(chat.error).toBeNull()
  })
})

describe('attaching thoughts', () => {
  it('attaches each thought once, a peer\'s by its stake, and detaches only the one named', () => {
    const chat = useChatStore()
    chat.attach({ id: 5, peer_id: 'peer-1', stake_id: 'fourthought:stake:peer.test:5', type: 'statement', thought: 'A.' })
    chat.attach({ id: 5, peer_id: 'peer-1', stake_id: 'fourthought:stake:peer.test:5', type: 'statement', thought: 'A.' })
    chat.attach({ id: 6, peer_id: 'peer-1' })
    chat.attach({ id: 6 })
    chat.attach({ id: '6' })
    expect(chat.attached).toEqual([
      { id: 'fourthought:stake:peer.test:5', peer_id: 'peer-1', type: 'statement', thought: 'A.' },
      { id: '6', peer_id: 'peer-1', type: null, thought: '' },
      { id: '6', peer_id: null, type: null, thought: '' }
    ])
    chat.detach(6)
    expect(chat.attached.map((r) => [r.id, r.peer_id])).toEqual([['fourthought:stake:peer.test:5', 'peer-1'], ['6', 'peer-1']])
  })
})

describe('a conversation that changes elsewhere', () => {
  const said = (...texts) => texts.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content }))
  /** Another device saves `messages`. */
  function saveElsewhere (messages, completed_run_id) {
    const { revision } = rhizome.state.chats['spk-alice']
    rhizome.state.chats['spk-alice'] = { revision: revision + 1, messages, completed_run_id }
  }
  const startElsewhere = (id = 'runelsewhere0000') => {
    rhizome.state.chatRuns[id] = { speaker_id: 'spk-alice', prompt: 'More?', history: [], status: 'in_progress' }
    return rhizome.state.chatRuns[id]
  }
  const finish = (run, response) => Object.assign(run, { status: 'completed', result: { response } })
  async function open (features = ['chat_events', 'proposal_set_aside']) {
    rhizome.state.features = features
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('Hi', 'Hello') }
    return signedIn()
  }
  afterEach(() => vi.useRealTimers())

  it('is taken up by a refresh, on a node that can say nothing changed and on one that cannot', async () => {
    for (const features of [['chat_events'], []]) {
      const chat = await open(features)
      const before = chat.messages
      await chat.refresh()
      expect(chat.messages).toBe(before)
      saveElsewhere(said('Hi', 'Hello', 'More?', 'Sure'))
      await chat.refresh()
      expect(chat.messages.map((m) => m.content)).toEqual(['Hi', 'Hello', 'More?', 'Sure'])
      expect(chat.changedElsewhere).toBe(true)
      // What is sent next is saved over what was read.
      rhizome.state.chatAnswer = () => 'Yes.'
      await chat.send('Really?')
      expect(chat.error).toBeNull()
      expect(rhizome.state.chats['spk-alice'].messages).toHaveLength(6)
      expect(chat.changedElsewhere).toBe(false)
      await resetApp()
      atNodeOrigin()
    }
  })

  it('withdraws the offer to undo a deletion, which would undo the change too', async () => {
    const chat = await open()
    await chat.remove(1)
    expect(chat.removed).not.toBeNull()
    saveElsewhere(said('Hi', 'Hello', 'More?', 'Sure'))
    await chat.refresh()
    expect(chat.removed).toBeNull()
  })

  it('shows the answer to a question asked there as it is written, leaving the saving to whoever asked', async () => {
    const sockets = fakeSockets()
    const chat = await open()
    const puts = requestsTo('PUT', '/api/chat/history')
    startElsewhere()
    saveElsewhere(said('Hi', 'Hello', 'More?'))
    await chat.refresh()
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    expect(chat.running).toBe(true)
    sockets[0].emit({ type: 'content_delta', delta: 'Of cou' })
    expect(chat.streaming).toBe('Of cou')
    saveElsewhere(said('Hi', 'Hello', 'More?', 'Of course'), 'runelsewhere0000')
    sockets[0].emit({ type: 'completed', result: { response: 'Of course' } })
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(chat.messages.map((m) => m.content)).toEqual(['Hi', 'Hello', 'More?', 'Of course'])
    expect(puts).toEqual([])
  })

  it('lets go of an answer once the conversation changes, as when it is taken back there', async () => {
    const sockets = fakeSockets()
    const chat = await open()
    const puts = requestsTo('PUT', '/api/chat/history')
    startElsewhere()
    saveElsewhere(said('Hi', 'Hello', 'More?'))
    await chat.refresh()
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'content_delta', delta: 'Of cou' })
    // Nothing changed yet.
    await chat.refresh()
    expect([chat.running, chat.streaming]).toEqual([true, 'Of cou'])
    // The run may go on, where the server cannot stop one.
    saveElsewhere(said('Hi', 'Hello'))
    await chat.refresh()
    expect([chat.running, chat.joining, chat.streaming]).toEqual([false, false, ''])
    sockets[0].emit({ type: 'completed', result: { response: 'Of course' } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(chat.messages.map((m) => m.content)).toEqual(['Hi', 'Hello'])
    expect(puts).toEqual([])
    // And its own question is asked as ever.
    rhizome.state.chatAnswer = () => 'Yes.'
    chat.send('Really?')
    await vi.waitFor(() => expect(sockets).toHaveLength(2))
    sockets[1].emit({ type: 'completed', result: { response: 'Yes.' } })
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(chat.messages.at(-1).content).toBe('Yes.')
  })

  it('waits for the run of a question only just asked, offering no retry meanwhile', async () => {
    const chat = await open()
    saveElsewhere(said('Hi', 'Hello', 'More?'))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await chat.refresh()
    expect([chat.joining, chat.running]).toEqual([true, false])
    startElsewhere()
    await vi.advanceTimersByTimeAsync(1100)
    await vi.waitFor(() => expect([chat.joining, chat.running]).toEqual([false, true]))
    chat.reset()
  })

  it('stops looking when the question is never run', async () => {
    const chat = await open()
    saveElsewhere(said('Hi', 'Hello', 'More?'))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await chat.refresh()
    await vi.advanceTimersByTimeAsync(8000)
    await vi.waitFor(() => expect([chat.joining, chat.running]).toEqual([false, false]))
  })

  it('saves the answer itself when the page that asked is gone, as after a refresh of the page', async () => {
    rhizome.state.features = ['chat_events', 'proposal_set_aside']
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('More?') }
    const run = startElsewhere()
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.running).toBe(true))
    finish(run, 'Of course')
    // Whoever asked is given a few seconds to save it.
    await vi.waitFor(() => expect(chat.running).toBe(false), { timeout: 9000 })
    const answer = { role: 'assistant', content: 'Of course', run_id: 'runelsewhere0000' }
    expect(chat.messages.at(-1)).toEqual(answer)
    expect(rhizome.state.chats['spk-alice'].messages.at(-1)).toEqual(answer)
  }, 12_000)

  it('takes an answer already saved by another page for its own, with no conflict', async () => {
    rhizome.state.chatAnswer = null
    const chat = await open()
    const sent = chat.send('More?')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    const [[id, run]] = Object.entries(rhizome.state.chatRuns)
    saveElsewhere(said('Hi', 'Hello', 'More?', 'Of course'), id)
    finish(run, 'Of course')
    await sent
    expect(chat.error).toBeNull()
    expect(chat.messages.map((m) => m.content)).toEqual(['Hi', 'Hello', 'More?', 'Of course'])
  })

  it('does not join a run it has just stopped', async () => {
    rhizome.state.chatAnswer = null
    const chat = await open(['chat_events'])
    chat.send('More?')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(await chat.stop()).toBe('More?')
    await chat.refresh()
    expect([chat.running, chat.joining, chat.messages.length]).toEqual([false, false, 2])
  })
})

describe('referring to a whole thread', () => {
  it('has the node load it for the answer, and again when asked again', async () => {
    rhizome.state.features = ['thread_references', 'thinking']
    rhizome.state.chatAnswer = () => 'It comes to this.'
    const chat = await signedIn()
    chat.attach({ id: 6, type: 'statement', thought: 'Alone.' })
    chat.attach({ id: 5, type: 'statement', thought: 'A.' })
    // The thread takes the place of its thought alone, which does not take it back.
    await chat.attachThread({ id: 5, type: 'statement', thought: 'A.' })
    chat.attach({ id: 5, type: 'statement', thought: 'A.' })
    await chat.attachThread({ id: 7, peer_id: 'peer-1', stake_id: 'fourthought:stake:peer.test:7', type: 'statement', thought: 'B.' })
    expect(chat.attached.map((r) => [r.id, Boolean(r.thread)])).toEqual([['6', false], ['5', true], ['fourthought:stake:peer.test:7', true]])
    const threads = [{ id: '5', peer_id: null }, { id: 'fourthought:stake:peer.test:7', peer_id: 'peer-1' }]
    await chat.send('What does this come to?')
    expect(rhizome.state.runThreads).toEqual([threads])
    await chat.regenerate(1, 'more concisely')
    await vi.waitFor(() => expect(rhizome.state.runThreads).toEqual([threads, threads]))
    await vi.waitFor(() => expect(chat.running).toBe(false))
    // A message that names none loads none.
    expect(await chat.send('And then?')).toBe(true)
    expect(rhizome.state.runThreads).toHaveLength(2)
  })

  it('refers to the thought alone on a node that cannot load threads', async () => {
    const chat = await signedIn()
    await chat.attachThread({ id: 5, type: 'statement', thought: 'A.' })
    expect(chat.attached).toEqual([{ id: '5', peer_id: null, type: 'statement', thought: 'A.' }])
  })
})

describe('discussing a thread', () => {
  it('waits for a running answer, and loads the conversation first', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    chat.send('Busy')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(await chat.discuss(1)).toBe(false)
    chat.reset()
    rhizome.state.chatAnswer = (prompt) => `You said: ${prompt}`
    expect(await chat.discuss(1)).toBe(true)
    expect(chat.loaded).toBe(true)
    await vi.waitFor(() => expect(chat.running).toBe(false))
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant'])
  })

  it('gives up when the conversation cannot be loaded', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const chat = useChatStore()
    fail('GET /api/chat/history', 500, 'boom')
    const prepared = requestsTo('POST', '/api/chat/thread-context')
    expect(await chat.discuss(1)).toBe(false)
    expect(chat.error).toMatchObject({ message: 'boom' })
    expect(prepared).toEqual([])
  })

  it('prepares the thread at revision 0 when the node did not say which revision it saved', async () => {
    const chat = await signedIn()
    server.use(...rhizome({ 'PUT /api/chat/history': () => HttpResponse.json({ speaker_id: 'spk-alice' }) }))
    await chat.clear()
    expect(chat.revision).toBeUndefined()
    server.resetHandlers()
    const prepared = requestsTo('POST', '/api/chat/thread-context')
    expect(await chat.discuss(1)).toBe(true)
    expect(prepared[0]).toMatchObject({ revision: 0 })
    await vi.waitFor(() => expect(chat.running).toBe(false))
  })

  it('drops a prepared thread, or its refusal, that arrives after a reset', async () => {
    const chat = await signedIn()
    const puts = requestsTo('PUT', '/api/chat/history')
    const refused = held('POST /api/chat/thread-context', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    const first = chat.discuss(1)
    await arrived(refused)
    chat.reset()
    refused.release()
    expect(await first).toBe(false)
    expect(chat.error).toBeNull()

    await chat.load()
    const prepared = held('POST /api/chat/thread-context', () => HttpResponse.json({ prompt: 'Integrate [this thread](/fourthought?thought=1).', preparation_token: 'tok' }))
    const second = chat.discuss(1)
    await arrived(prepared)
    chat.reset()
    prepared.release()
    expect(await second).toBe(false)
    expect(puts).toEqual([])
  })

  it('starts no run when the prepared prompt cannot be saved', async () => {
    const chat = await signedIn()
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.discuss(1)).toBe(false)
    expect(chat.running).toBe(false)
    expect(chat.error).toMatchObject({ message: 'disk full' })
    expect(rhizome.state.chatRuns).toEqual({})
  })
})

describe('deciding on proposals', () => {
  // A discard the node was not told of is kept for the next visit.
  afterEach(() => localStorage.clear())

  async function waiting (...list) {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(...list)
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(list.length))
    return chat
  }

  it('reads again the proposals that refer to one staked', async () => {
    const chat = await waiting(proposal('p1'), proposal('p3', { references: undefined }), proposal('p2', { references: ['proposal:p1'] }))
    const entry = await chat.stakeProposal('p1')
    await vi.waitFor(() => expect(chat.proposals.find((p) => p.id === 'p2').references).toEqual([entry.id]))
  })

  it('decides on a proposal once at a time', async () => {
    const chat = await waiting(proposal('p1'))
    const stakes = pathsTo('POST', '/api/chat/proposals/')
    const first = chat.stakeProposal('p1')
    expect(await chat.stakeProposal('p1')).toBeNull()
    expect((await first).thought).toBe('p1.')
    expect(stakes).toHaveLength(1)
  })

  it('drops a decision, or its refusal, that settles after a reset', async () => {
    const chat = await waiting(proposal('p1'))
    const gate = held('POST /api/chat/proposals/:id', () => HttpResponse.json({ proposal: {}, entry: { id: 9 } }))
    const staked = chat.stakeProposal('p1')
    await arrived(gate)
    chat.reset()
    gate.release()
    expect(await staked).toBeNull()
    expect(chat.deciding).toEqual({})

    rhizome.state.features = ['stake_confirmation']
    await chat.load()
    await vi.waitFor(() => expect(chat.proposals).toHaveLength(1))
    const refusing = held('POST /api/chat/proposals/:id', () => HttpResponse.json({ error: 'boom' }, { status: 500 }))
    chat.discardProposal('p1')
    const discarded = chat.settleDiscard()
    await arrived(refusing)
    chat.reset()
    refusing.release()
    expect(await discarded).toBe(false)
    expect(chat.proposalErrors).toEqual({})
  })

  describe('discarded', () => {
    const statusOf = (id) => rhizome.state.proposals.find((p) => p.id === id).status
    const shown = (chat) => chat.proposals.map((p) => p.id)
    const kept = () => Object.keys(localStorage).filter((k) => k.startsWith('fourthought-proposal-discards:'))

    it('goes at once, and comes back as it was with undo', async () => {
      const chat = await waiting(proposal('p1'), proposal('p2', { reply_to: 'proposal:p1' }))
      keepEdits('p1', { thought: 'Mine.' }, false)
      await chat.discardProposal('p1')
      expect(shown(chat)).toEqual(['p2'])
      // Read again meanwhile, it stays hidden, and its edits stay kept.
      await chat.loadProposals()
      expect(shown(chat)).toEqual(['p2'])
      chat.undoDiscard()
      expect(chat.discarded).toBeNull()
      expect(shown(chat)).toEqual(['p1', 'p2'])
      expect(chat.proposals[1].reply_to).toBe('proposal:p1')
      expect(keptEdits('p1').edits).toEqual({ thought: 'Mine.' })
      expect(statusOf('p1')).toBe('pending')
      expect(kept()).toEqual([])
      // With nothing on offer, it does nothing.
      chat.undoDiscard()
      expect(shown(chat)).toEqual(['p1', 'p2'])
    })

    it('takes the links to it from the others once the node is told', async () => {
      const chat = await waiting(proposal('p1'), proposal('p2', { reply_to: 'proposal:p1' }))
      await chat.discardProposal('p1')
      expect(await chat.settleDiscard()).toBe(true)
      expect(chat.proposals.map((p) => [p.id, p.reply_to])).toEqual([['p2', null]])
    })

    it('reads nothing into the store when it is reset while those links are read', async () => {
      const chat = await waiting(proposal('p1'), proposal('p2', { reply_to: 'proposal:p1' }))
      const gate = held('GET /api/chat/proposals', () => HttpResponse.json({ proposals: [proposal('p2')] }))
      await chat.discardProposal('p1')
      const settled = chat.settleDiscard()
      await arrived(gate)
      chat.reset()
      gate.release()
      expect(await settled).toBe(false)
      expect(chat.proposals).toEqual([])
    })

    it('is final once another is, which is then the one to undo', async () => {
      const chat = await waiting(proposal('p1'), proposal('p2'))
      await chat.discardProposal('p1')
      await chat.discardProposal('p2')
      await vi.waitFor(() => expect(statusOf('p1')).toBe('discarded'))
      chat.undoDiscard()
      expect(shown(chat)).toEqual(['p2'])
      expect(statusOf('p2')).toBe('pending')
      await vi.waitFor(() => expect(kept()).toEqual([]))
    })

    it('is told to the node before the next message, so Iris knows', async () => {
      const chat = await waiting(proposal('p1'))
      await chat.discardProposal('p1')
      let then
      server.events.on('request:start', ({ request }) => {
        if (new URL(request.url).pathname === '/api/chat/run') then = statusOf('p1')
      })
      await chat.send('What next?')
      expect(then).toBe('discarded')
      expect(chat.discarded).toBeNull()
    })

    it('is told to the node on the next visit when the page closed first', async () => {
      const first = await waiting(proposal('p1'), proposal('p2'))
      await first.discardProposal('p1')
      expect(kept()).toHaveLength(1)
      first.reset()
      await first.load()
      await vi.waitFor(() => expect(statusOf('p1')).toBe('discarded'))
      await vi.waitFor(() => expect(kept()).toEqual([]))
      expect(shown(first)).toEqual(['p2'])
    })

    it('shows it again, with why, when the node will not discard it', async () => {
      const chat = await waiting(proposal('p1'))
      fail('POST /api/chat/proposals/:id', 503, 'busy')
      await chat.discardProposal('p1')
      expect(await chat.settleDiscard()).toBe(false)
      expect(shown(chat)).toEqual(['p1'])
      expect(chat.proposalErrors).toEqual({ p1: 'busy' })
    })

    it('starts no answer when the store is reset while the node is told', async () => {
      const chat = await waiting(proposal('p1'))
      const gate = held('POST /api/chat/proposals/:id', () => HttpResponse.json({ proposal: {} }))
      const runs = pathsTo('POST', '/api/chat/run')
      await chat.discardProposal('p1')
      const sent = chat.send('What next?')
      await arrived(gate)
      chat.reset()
      gate.release()
      await sent
      expect(runs).toEqual([])
    })
  })

  it('ends the session when deciding finds the speaker signed out', async () => {
    const chat = await waiting(proposal('p1'))
    fail('POST /api/chat/proposals/:id', 401, 'authentication required')
    await chat.discardProposal('p1')
    expect(await chat.settleDiscard()).toBe(false)
    expect(useSessionStore().status).toBe('anonymous')
    expect(chat.proposalErrors).toEqual({ p1: 'authentication required' })
  })

  it('says it could not save when the failure has no words', async () => {
    const chat = await waiting(proposal('p1'))
    vi.spyOn(useRhizome(), 'stakeProposal').mockRejectedValue({ status: 500 })
    expect(await chat.stakeProposal('p1')).toBeNull()
    expect(chat.proposalErrors).toEqual({ p1: 'Could not save' })
    expect(chat.proposals.map((p) => p.id)).toEqual(['p1'])
  })

  it('ignores a revision that names no proposal', async () => {
    rhizome.state.chatAnswer = null
    const chat = await waiting(proposal('p1'))
    const sockets = fakeSockets()
    const sent = chat.send('Revise')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'proposal_revised' })
    sockets[0].emit({ type: 'proposal_revised', proposal: { id: 'other', thought: 'Elsewhere.' } })
    expect(chat.proposals.map((p) => p.thought)).toEqual(['p1.'])
    sockets[0].emit({ type: 'completed', result: { response: 'Done.' } })
    await sent
  })

  it('stakes every waiting proposal, a reply after its parent, without a staker of its own', async () => {
    const chat = await waiting(proposal('p2', { reply_to: 'proposal:p1' }), proposal('p1'))
    const all = chat.stakeAll()
    // Staking already: a second call waits for nothing.
    await chat.stakeAll()
    await all
    const [first, second] = rhizome.state.entries.slice(-2)
    expect([first.thought, second.thought]).toEqual(['p1.', 'p2.'])
    expect(second.reply_to).toBe(first.id)
    expect(chat.proposals).toEqual([])
    expect(chat.stakingAll).toBe(false)
  })

  it('keeps the staker registered last when an earlier one is removed', async () => {
    const chat = await waiting(proposal('p1'))
    const first = vi.fn(async () => null)
    const second = vi.fn(async () => null)
    const removeFirst = chat.registerStaker('p1', first)
    const removeSecond = chat.registerStaker('p1', second)
    removeFirst()
    await chat.stakeAll()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    // With none left, the proposal stakes as the node has it.
    removeSecond()
    await chat.stakeAll()
    expect(chat.proposals).toEqual([])
    expect(rhizome.state.entries.at(-1).thought).toBe('p1.')
  })

  it('stops staking every proposal after a reset', async () => {
    const chat = await waiting(proposal('p1'), proposal('p2'))
    const gate = held('POST /api/chat/proposals/:id', () => HttpResponse.json({ proposal: {}, entry: { id: 9 } }))
    const stakes = pathsTo('POST', '/api/chat/proposals/')
    const all = chat.stakeAll()
    await arrived(gate)
    chat.reset()
    gate.release()
    await all
    expect(stakes).toEqual(['/api/chat/proposals/p1'])
    expect(chat.stakingAll).toBe(false)
  })
})

describe('answers kept and set aside', () => {
  const said = (text) => [{ role: 'user', content: text }, { role: 'assistant', content: `You said: ${text}` }]

  async function talked (messages, features = []) {
    rhizome.state.features = features
    rhizome.state.chats['spk-alice'] = { revision: 1, messages }
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.thinks).not.toBeNull())
    return chat
  }

  it('keeps the conversation when answering again cannot save', async () => {
    const chat = await talked(said('One'))
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.regenerate(1, null)).toBe(false)
    expect(chat.messages).toEqual(said('One'))
    expect(rhizome.state.chatRuns).toEqual({})
  })

  it('sets nothing aside on a node that cannot', async () => {
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'First.', run_id: 'r-old' }])
    const asides = requestsTo('POST', '/api/chat/proposal-runs')
    expect(await chat.remove(0)).toBe(true)
    expect(chat.messages).toEqual([])
    expect(asides).toEqual([])
  })

  it('sets nothing aside when the store is reset while a discard is told', async () => {
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'First.', run_id: 'r-old' }], ['stake_confirmation', 'proposal_set_aside'])
    rhizome.state.proposals.push(proposal('p1'))
    await chat.loadProposals()
    const asides = requestsTo('POST', '/api/chat/proposal-runs')
    const gate = held('POST /api/chat/proposals/:id', () => HttpResponse.json({ proposal: {} }))
    await chat.discardProposal('p1')
    const removing = chat.remove(1)
    await arrived(gate)
    chat.reset()
    gate.release()
    await removing
    localStorage.clear()
    expect(asides).toEqual([])
  })

  it('keeps the proposals shown when the node answers without them', async () => {
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'First.', run_id: 'r-old' }], ['stake_confirmation', 'proposal_set_aside'])
    rhizome.state.proposals.push(proposal('kept'))
    await chat.loadProposals()
    server.use(...rhizome({ 'POST /api/chat/proposal-runs': () => HttpResponse.json({}) }))
    expect(await chat.remove(1)).toBe(true)
    expect(chat.proposals.map((p) => p.id)).toEqual(['kept'])
  })

  it('deletes even when the proposals cannot be set aside, ending the session if the node signed out', async () => {
    const chat = await talked([...said('One'), { role: 'user', content: 'Two' }, { role: 'assistant', content: 'Second.', run_id: 'r-2' }], ['proposal_set_aside'])
    fail('POST /api/chat/proposal-runs', 500, 'boom')
    expect(await chat.remove(2)).toBe(true)
    expect(useSessionStore().status).toBe('authenticated')
    await chat.undoRemove()
    fail('POST /api/chat/proposal-runs', 401, 'authentication required')
    expect(await chat.remove(2)).toBe(true)
    expect(chat.messages).toEqual(said('One'))
    expect(useSessionStore().status).toBe('anonymous')
  })

  it('does not answer again once another message is on its way', async () => {
    rhizome.state.chatAnswer = null
    const chat = await talked(said('One'))
    const again = chat.regenerate(1)
    const sent = chat.send('Other')
    expect(await again).toBe(false)
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(Object.values(rhizome.state.chatRuns)[0].prompt).toBe('Other')
    chat.reset()
    await sent
  })

  it('does not answer again when a message is sent while its proposals are set aside', async () => {
    rhizome.state.chatAnswer = null
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'First.', run_id: 'r-old' }], ['proposal_set_aside'])
    const asides = held('POST /api/chat/proposal-runs', () => HttpResponse.json({ proposals: [] }))
    const again = chat.regenerate(1)
    await arrived(asides)
    const sent = chat.send('Other')
    asides.release()
    expect(await again).toBe(false)
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(Object.values(rhizome.state.chatRuns)[0].prompt).toBe('Other')
    chat.reset()
    await sent
  })

  it('shows only a version that exists, while nothing runs, and keeps the one shown when saving fails', async () => {
    const versions = [{ content: 'A' }, { content: 'B' }]
    rhizome.state.chatAnswer = null
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'B', versions }], ['answer_versions'])
    expect(await chat.showVersion(1, 5)).toBe(false)
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.showVersion(1, 0)).toBe(false)
    expect(chat.messages[1].content).toBe('B')
    server.resetHandlers()
    chat.send('Two')
    await vi.waitFor(() => expect(chat.running).toBe(true))
    expect(await chat.showVersion(1, 0)).toBe(false)
    chat.reset()
  })

  it('deletes the version shown, showing its neighbour with its thinking', async () => {
    const versions = [{ content: 'A', thinking: 'Thought A.' }, { content: 'B' }]
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'B', versions }], ['answer_versions', 'thinking'])
    expect(await chat.remove(1)).toBe(true)
    expect(chat.messages[1]).toEqual({ role: 'assistant', content: 'A', versions: [versions[0]], thinking: 'Thought A.' })
    expect(await chat.undoRemove()).toBe(true)
    expect(chat.messages[1]).toEqual({ role: 'assistant', content: 'B', versions })
  })

  it('keeps everything when a deletion, or its undoing, cannot be saved', async () => {
    const versions = [{ content: 'A' }, { content: 'B' }]
    const chat = await talked([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'B', versions }, ...said('Two')], ['answer_versions'])
    const before = chat.messages
    expect(await chat.remove(9)).toBe(false)
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.remove(1)).toBe(false)
    expect(await chat.remove(2)).toBe(false)
    expect(chat.messages).toEqual(before)
    expect(chat.removed).toBeNull()
    server.resetHandlers()
    expect(await chat.remove(2)).toBe(true)
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.undoRemove()).toBe(false)
    expect(chat.messages).toHaveLength(2)
    expect(chat.removed).toBeNull()
  })

  it('edits only with text', async () => {
    const chat = await talked(said('One'))
    expect(await chat.edit(0, undefined)).toBe(false)
    expect(chat.messages).toEqual(said('One'))
  })
})

describe('while a message is on its way', () => {
  it('neither retries, deletes, clears nor stops more than once', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'One' }, { role: 'assistant', content: 'Answer' }] }
    const chat = await signedIn()
    expect(await chat.stop()).toBeNull()
    await chat.retry()
    expect(rhizome.state.chatRuns).toEqual({})
    chat.send('Two')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    await chat.retry()
    expect(await chat.remove(0)).toBe(false)
    expect(await chat.clear()).toBe(false)
    expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1)
    chat.reset()
  })

  it('takes nothing back when stopped before the message was saved', async () => {
    const chat = await signedIn()
    const gate = held('PUT /api/chat/history', () => HttpResponse.json({ speaker_id: 'spk-alice', revision: 1 }))
    const sent = chat.send('Oops')
    await arrived(gate)
    expect(await chat.stop()).toBeNull()
    gate.release()
    expect(await sent).toBe(false)
    expect(rhizome.state.chatRuns).toEqual({})
  })

  it('takes nothing back when the message cannot be taken off the node', async () => {
    rhizome.state.chatAnswer = null
    const chat = await signedIn()
    chat.send('Oops')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    fail('PUT /api/chat/history', 500, 'disk full')
    expect(await chat.stop()).toBeNull()
    expect(chat.messages).toEqual([{ role: 'user', content: 'Oops' }])
    expect(chat.error).toMatchObject({ message: 'disk full' })
  })
})

describe("the node's review queue", () => {
  const queued = (id, fields = {}, status = 'pending') => ({
    id,
    status,
    payload: { thought: `Proposed ${id}.`, type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.7, valence: 0.1, reply_to: null, references: [], author: 'agent', ...fields }
  })
  const queue = (entries = [], review = true) => { rhizome.state.stakeQueue = { conversation_id: 'c1', review, entries } }
  const own = (id) => ({ id, owner: 'spk-alice', status: 'pending', author: 'agent', thought: `Own ${id}.`, type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.5, valence: 0, reply_to: null, references: [] })
  const ids = (chat) => chat.proposals.map((p) => p.id)
  const discardEvery = (chat) => {
    chat.discardAll()
    return chat.settleDiscard()
  }
  const loaded = async () => {
    const chat = await signedIn()
    await chat.loadProposals()
    return chat
  }

  it('holds what Iris proposes, without what is already staked', async () => {
    queue([queued('a'), queued('b', {}, 'staked'), queued('c', { parent_proposal: 'a' }, 'submitting')])
    const chat = await loaded()
    expect(chat.confirmsStakes).toBe(true)
    expect(chat.review).toBe(true)
    expect(chat.proposals).toMatchObject([
      { id: 'a', thought: 'Proposed a.', queued: true, conversation_id: 'c1', unverified: false, reply_to: null },
      { id: 'c', reply_to: 'proposal:a', unverified: true }
    ])
  })

  it('is not asked for again on a node without one', async () => {
    const reads = requestsTo('GET', '/api/chat/stakes')
    const chat = await signedIn()
    await vi.waitFor(() => expect(chat.confirmsStakes).toBe(false))
    await chat.loadProposals()
    expect(reads).toHaveLength(1)
    expect(chat.confirmsStakes).toBe(false)
    expect(chat.review).toBeNull()
  })

  it('shows beside the proposals of runs that confirm stakes', async () => {
    rhizome.state.features = ['stake_confirmation', 'proposal_set_aside', 'answer_versions']
    rhizome.state.proposals.push(own('mine'))
    queue([queued('a')], false)
    const chat = await loaded()
    expect(ids(chat)).toEqual(['mine', 'a'])
    expect(chat.confirmsStakes).toBe(true)
    // Setting an answer's proposals aside leaves the queue's.
    await chat.send('Hello')
    await chat.regenerate(1)
    expect(ids(chat)).toContain('a')
  })

  it('that cannot be read keeps what was shown, and the rest', async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(own('mine'))
    queue([queued('a')])
    const chat = await loaded()
    server.use(...rhizome({ 'GET /api/chat/stakes': () => HttpResponse.json({ error: 'busy' }, { status: 503 }) }))
    rhizome.state.proposals.push(own('later'))
    await chat.loadProposals()
    expect(ids(chat)).toEqual(['mine', 'later', 'a'])
  })

  it('ends the session when it has expired', async () => {
    queue()
    const chat = await loaded()
    server.use(...rhizome({ 'GET /api/chat/stakes': () => HttpResponse.json({ error: 'authentication required' }, { status: 401 }) }))
    await chat.loadProposals()
    expect(useSessionStore().status).not.toBe('ready')
  })

  it('copes with a queue that lists nothing', async () => {
    server.use(...rhizome({ 'GET /api/chat/stakes': () => HttpResponse.json({ conversation_id: 'c1', review: true }) }))
    expect((await loaded()).proposals).toEqual([])
  })

  it('stakes one as it reads, or as edited first', async () => {
    queue([queued('a'), queued('b')])
    const chat = await loaded()
    expect(await chat.stakeProposal('a')).toEqual({ id: 4 })
    expect(await chat.stakeProposal('b', { thought: 'Better b.', verity: 0.9 })).toEqual({ id: 5 })
    expect(rhizome.state.entries.slice(-2)).toMatchObject([
      { thought: 'Proposed a.', verity: 0.7, valence: 0.1 },
      { thought: 'Better b.', verity: 0.9, valence: 0.1 }
    ])
    expect(chat.proposals).toEqual([])
  })

  it('stakes them all, a reply after the one it replies to', async () => {
    queue([queued('b', { parent_proposal: 'a' }), queued('a')])
    const chat = await loaded()
    await chat.stakeAll()
    expect(rhizome.state.entries.slice(-2)).toMatchObject([{ id: 4, thought: 'Proposed a.' }, { thought: 'Proposed b.', reply_to: 4 }])
    expect(chat.proposals).toEqual([])
  })

  it('refuses one changed elsewhere, and shows it as it is now', async () => {
    queue([queued('a')])
    const chat = await loaded()
    rhizome.state.stakeQueue.entries[0].payload.thought = 'Changed elsewhere.'
    expect(await chat.stakeProposal('a')).toBeNull()
    expect(chat.proposalErrors.a).toBe('Draft changed. Review the updated text before staking.')
    expect(chat.proposals[0].thought).toBe('Changed elsewhere.')
    expect(rhizome.state.entries).toHaveLength(3)
  })

  it('keeps edits here rather than telling the node', async () => {
    queue([queued('a')])
    const chat = await loaded()
    keepEdits('a', { thought: 'Mine.' }, false)
    const posts = requestsTo('POST', '/api/chat/proposals')
    await chat.send('Hello')
    expect(posts).toEqual([])
    expect(keptEdits('a').edits).toEqual({ thought: 'Mine.' })
  })

  it('discards all at once, with those of its own', async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(own('mine'))
    queue([queued('a'), queued('b')])
    const chat = await loaded()
    chat.discardAll()
    expect(chat.proposals).toEqual([])
    expect(rhizome.state.stakeQueue.entries).toHaveLength(2)
    expect(await chat.settleDiscard()).toBe(true)
    expect(chat.proposals).toEqual([])
    expect(rhizome.state.stakeQueue.entries).toEqual([])
    expect(rhizome.state.proposals[0].status).toBe('discarded')
    // Nothing left to discard asks the node for nothing.
    const clears = requestsTo('POST', '/api/chat/stakes')
    chat.discardAll()
    expect(await chat.settleDiscard()).toBe(true)
    expect(clears).toEqual([])
  })

  it('brings them all back with undo', async () => {
    queue([queued('a'), queued('b')])
    const chat = await loaded()
    const clears = requestsTo('POST', '/api/chat/stakes')
    chat.discardAll()
    chat.undoDiscard()
    expect(ids(chat)).toEqual(['a', 'b'])
    expect(await chat.settleDiscard()).toBe(true)
    expect(clears).toEqual([])
  })

  it('discards none when the queue has taken another since, and shows them all', async () => {
    queue([queued('a')])
    const chat = await loaded()
    chat.discardAll()
    rhizome.state.stakeQueue.entries.push(queued('b'))
    expect(await chat.settleDiscard()).toBe(false)
    expect(ids(chat)).toEqual(['a', 'b'])
    expect(rhizome.state.stakeQueue.entries).toHaveLength(2)
  })

  it('drops the queue read before a discard once the store is reset', async () => {
    queue([queued('a')])
    const chat = await loaded()
    let answer
    server.use(...rhizome({ 'GET /api/chat/stakes': () => new Promise((resolve) => { answer = () => resolve(HttpResponse.json({ review: true, entries: [] })) }) }))
    const clears = requestsTo('POST', '/api/chat/stakes')
    chat.discardAll()
    const settled = chat.settleDiscard()
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    chat.reset()
    answer()
    expect(await settled).toBe(false)
    expect(clears).toEqual([])
  })

  it('keeps one of its own the node will not discard', async () => {
    rhizome.state.features = ['stake_confirmation']
    rhizome.state.proposals.push(own('mine'))
    queue([queued('a')])
    const chat = await loaded()
    server.use(...rhizome({ 'POST /api/chat/proposals/:id': () => HttpResponse.json({ error: 'busy' }, { status: 503 }) }))
    chat.discardAll()
    expect(await chat.settleDiscard()).toBe(false)
    expect(ids(chat)).toEqual(['mine'])
    expect(chat.proposalErrors.mine).toBe('busy')
  })

  it('keeps them, and says why, when the node will not discard them', async () => {
    queue([queued('a')])
    const chat = await loaded()
    server.use(...rhizome({ 'POST /api/chat/stakes/clear': () => HttpResponse.json({ error: 'Staking is not enabled for this account' }, { status: 403 }) }))
    chat.discardAll()
    expect(await chat.settleDiscard()).toBe(false)
    expect(ids(chat)).toEqual(['a'])
    expect(chat.error.message).toBe('Staking is not enabled for this account')
  })

  it('turned off, warns until Iris is to ask first', async () => {
    queue([], false)
    const chat = await loaded()
    expect([chat.confirmsStakes, chat.review]).toEqual([false, false])
    await chat.askFirst()
    expect([chat.confirmsStakes, chat.review]).toEqual([true, true])
    expect(rhizome.state.stakeQueue.review).toBe(true)
  })

  it('says why Iris could not be made to ask first', async () => {
    queue([], false)
    const chat = await loaded()
    server.use(...rhizome({ 'PUT /api/chat/stakes/review': () => HttpResponse.json({ error: 'no' }, { status: 403 }) }))
    await chat.askFirst()
    expect(chat.error.message).toBe('no')
    expect(chat.review).toBe(false)
  })

  it.each([
    ['discarding', 'POST /api/chat/stakes/clear', discardEvery, 200],
    ['a refused discard', 'POST /api/chat/stakes/clear', discardEvery, 403],
    ['asking first', 'PUT /api/chat/stakes/review', (chat) => chat.askFirst(), 200],
    ['a refused asking first', 'PUT /api/chat/stakes/review', (chat) => chat.askFirst(), 403],
    ['a refused stake', 'POST /api/chat/stakes/:id/approve', (chat) => chat.stakeProposal('a'), 400],
    ['reading a refused stake again', 'GET /api/chat/stakes', (chat) => {
      rhizome.state.stakeQueue.entries[0].payload.thought = 'Changed elsewhere.'
      return chat.stakeProposal('a')
    }, 200],
    ['discarding its own first', 'POST /api/chat/proposals/:id', async (chat) => {
      rhizome.state.features = ['stake_confirmation']
      rhizome.state.proposals.push(own('mine'))
      chat.reset()
      await chat.loadProposals()
      return discardEvery(chat)
    }, 200]
  ])('drops the outcome of %s once the store is reset', async (_what, route, act, status) => {
    queue([queued('a')], false)
    const chat = await loaded()
    let answer
    server.use(...rhizome({ [route]: () => new Promise((resolve) => { answer = () => resolve(HttpResponse.json({ error: 'late' }, { status })) }) }))
    const acting = act(chat)
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    chat.reset()
    answer()
    await acting
    expect(chat.error).toBeNull()
    expect(chat.proposals).toEqual([])
    expect(chat.proposalErrors).toEqual({})
  })
})

describe('reviewing a recording', () => {
  it("asks in Rhizome's words, naming the document, and leaves what is attached for the next message", async () => {
    const chat = await signedIn()
    chat.attach({ id: 1, type: 'statement', thought: 'The river is rising.' })
    expect(await chat.reviewRecording({ id: 'doc1', name: 'Transcript-1.txt' })).toBe(true)
    expect(chat.messages[0].content).toBe('Review my completed recording, "Transcript-1.txt", and propose relevant FourThought stakes.')
    expect(rhizome.state.recordings).toEqual(['doc1'])
    expect(chat.attached).toHaveLength(1)
    await chat.send('And this?')
    expect(rhizome.state.recordings).toEqual(['doc1'])
  })
})

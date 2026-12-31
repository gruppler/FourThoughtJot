import { defineStore } from 'pinia'
import { computed, nextTick, ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { followRun, runSocketUrl } from 'src/services/runs.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { splitReferences, withReferences } from 'src/utils/chat-references.js'
import * as proposalEdits from 'src/utils/proposal-edits.js'

// "Integrate [this thread](…)": a request the node prepares, never sent as plain text.
const THREAD_REQUEST = /^Integrate \[this thread\]\(\/fourthought\?thought=([^)&\s]+)(?:&node=([^)\s]+))?\)\.$/
const BARE_STAKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?::[1-9][0-9]*)?$/i

/** The thread an "Integrate this thread" message asks about (`{ id, peerId }`), or null. */
export function threadRequest (content) {
  const match = THREAD_REQUEST.exec(String(content ?? ''))
  if (!match) return null
  let id = decodeURIComponent(match[1])
  if (BARE_STAKE.test(id)) id = `fourthought:stake:${id}`
  return { id, peerId: match[2] ? decodeURIComponent(match[2]) : null }
}

// A question just saved elsewhere is run a moment later (a thread may load first): when to look for its run (ms).
const JOIN_AFTER_MS = [0, 1000, 2000, 4000]
// How long whoever asked is left to save an answer, before a page that joined its run does (s).
const SAVE_GRACE_S = 5
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The most answers kept for one question.
export const MAX_VERSIONS = 20

// A link from one proposal to another not yet staked: `proposal:<id>`.
const PROPOSAL_LINK = /^proposal:(.+)$/
/** The proposal `link` (a reply_to or reference) names, or null. */
export const linkedProposal = (link) => PROPOSAL_LINK.exec(String(link ?? ''))?.[1] ?? null
const linksTo = (proposal, id) =>
  linkedProposal(proposal.reply_to) === id || (proposal.references ?? []).some((ref) => linkedProposal(ref) === id)

// What can change in a proposal from the review queue.
export const QUEUE_EDITABLE = ['thought', 'verity', 'valence']
/**
 * An entry of the node's review queue as a proposal: `queued`, with the
 * conversation it is staked in, and `unverified` when an earlier try to stake
 * it may have gone through.
 */
const fromQueue = ({ id, status, payload, created_at }, conversation_id) => ({
  ...payload,
  id,
  created_at,
  reply_to: payload.parent_proposal ? `proposal:${payload.parent_proposal}` : payload.reply_to ?? null,
  queued: true,
  conversation_id,
  unverified: status === 'submitting'
})

const failure = (err) => ({ kind: err?.kind ?? 'server', status: err?.status ?? 0, message: err?.message ?? String(err) })

/** The run's answer text from a `completed` result. */
const responseOf = (result) => (typeof result?.response === 'string' ? result.response : '')

/**
 * A store, kept under `id`, for the speaker's conversation with one agent,
 * which its server keeps and saves by revision. `api()` gives that server's
 * client, with the chat methods of `createClient` under the same names, and
 * `socketPath` is where its runs' websockets are, before the run's id.
 * Edits to its proposals are kept in this browser unless `keepsEdits` is false.
 * A discarded proposal is hidden, and its server told only once the offer to
 * undo ends (`settleDiscard`), unless `undoesDiscards` is false: then at once.
 *
 * `send(text)` saves the message, starts a run with the earlier messages as
 * history, follows it (the websocket where the page shares the node's origin,
 * else `/api/chat/status` once a second; a dropped socket falls back to
 * polling) and saves the answer. `steps` lists the run's tool calls as they
 * arrive; over the websocket, `streaming` holds the answer as it is written
 * and `thinking` the model's reasoning, which the saved answer keeps where
 * the node supports it (`thinks`, feature `thinking`). The speaker's
 * `thinkFirst` setting asks such a node to think before answering. A run that fails leaves the message in the conversation, and
 * `retry()` runs it again. A save that finds the conversation changed
 * elsewhere (409) reloads it and sets `error.kind` to `conflict`.
 *
 * `refresh()` takes up what changed on the server since, as from another
 * device. A question still being answered, asked there or by a page since
 * closed, has its run joined: the answer shows as it is written, and is saved
 * here when whoever asked does not. A joined run is let go once the
 * conversation changes: it was answered, or taken back.
 *
 * `reset()` forgets everything and drops every answer still out.
 */
export const createChatStore = (id, { api, socketPath, keepsEdits = true, undoesDiscards = true }) => defineStore(id, () => {
  const keepEdits = keepsEdits ? proposalEdits.keepEdits : () => {}
  const keepOnly = keepsEdits ? proposalEdits.keepOnly : () => {}
  const keptEdits = keepsEdits ? proposalEdits.keptEdits : () => null
  const { keepDiscards, keptDiscards } = proposalEdits
  const messages = ref([])
  // The conversation before the last deletion, while it can be undone.
  const removed = ref(null)
  // Thoughts the next message refers to: `{ id, peer_id, type, thought }`.
  const attached = ref([])
  const revision = ref(null)
  const speakerId = ref(null)
  const loaded = ref(false)
  const loading = ref(false)
  const running = ref(false)
  // Looking for the run of a question asked elsewhere, which may yet be answered.
  const joining = ref(false)
  // Whether the messages were last changed elsewhere, not here.
  const changedElsewhere = ref(false)
  // Whether the node says when the conversation changes (feature `chat_events`).
  const tellsChanges = ref(false)
  const steps = ref([])
  // The answer and the model's reasoning so far, while a run streams them.
  const streaming = ref('')
  const thinking = ref('')
  // Whether the node thinks on request and keeps thinking with answers; null until known.
  const thinks = ref(null)
  // Whether the node keeps past conversations (feature `conversations`), so a new one loses nothing.
  const keepsChats = ref(false)
  const error = ref(null)
  // Stakes Iris proposed, awaiting the speaker (oldest first), and whether
  // the node asks at all: null until known, false where it stakes at once.
  const every = ref([])
  // Those discarded here that the node still has: on offer to undo, or being told of now.
  const hidden = ref([])
  const proposals = computed(() => every.value.filter((p) => !hidden.value.includes(p.id)))
  // The ids of the proposals just discarded, while that can be undone.
  const discarded = ref(null)
  const confirmsStakes = ref(null)
  // Whether the node's review queue (0.1.8) holds what Iris stakes for the speaker; null on a node without one.
  const review = ref(null)
  // A proposal being staked or discarded, and the last failure, by id.
  const deciding = ref({})
  const proposalErrors = ref({})

  let epoch = 0
  let socket = null
  // The run whose answer the server's conversation was last saved with.
  let completedRun = null

  function fail (err) {
    if (err?.kind === 'auth') useSessionStore().expire()
    error.value = failure(err)
  }

  function take (data) {
    messages.value = Array.isArray(data.messages) ? data.messages : []
    revision.value = data.revision ?? 0
    speakerId.value = data.speaker_id ?? useSessionStore().speakerId
    completedRun = data.completed_run_id ?? null
    changedElsewhere.value = true
  }

  /** Reads the conversation, joining a run still answering it unless `joins` is false. */
  async function load ({ joins = true } = {}) {
    const started = epoch
    loading.value = true
    try {
      const data = await api().chatHistory()
      if (started !== epoch) return
      take(data)
      loaded.value = true
      loadProposals()
      if (joins) join()
    } catch (err) {
      if (started === epoch) fail(err)
    } finally {
      if (started === epoch) loading.value = false
    }
  }

  /** Takes up the server's conversation if it changed while `valid()`. Resolves whether it did. */
  async function pull (valid) {
    const known = revision.value
    const data = await api().chatHistory(known)
    // Saved here meanwhile: what was read may be from before that.
    if (!valid() || revision.value !== known || (data.revision ?? 0) === known) return false
    take(data)
    // It would put back a conversation that is no longer this one.
    removed.value = null
    return true
  }

  // The joined run being followed, if any.
  let joined = null
  const letGo = () => {
    joined = null
    runId = null
    try { socket?.close() } catch {}
    socket = null
    running.value = false
    streaming.value = ''
    thinking.value = ''
  }

  let refreshing = null
  let refreshAgain = false
  /**
   * Takes up what changed on the server since: messages, proposals, and an
   * answer being written. Does nothing while a run begun here goes on. Never rejects.
   */
  function refresh () {
    const busy = () => running.value && !joined
    if (!loaded.value || loading.value || busy()) return Promise.resolve()
    // One under way may have read too early.
    refreshAgain = true
    refreshing ??= (async () => {
      const started = epoch
      const idle = () => started === epoch && !busy()
      try {
        while (refreshAgain && idle()) {
          refreshAgain = false
          const changed = await pull(idle)
          if (!idle()) return
          if (changed && joined) letGo()
          loadProposals()
          join(changed)
        }
      } catch (err) {
        // Unreachable just now: the next check may do better.
        if (started === epoch && err?.kind === 'auth') useSessionStore().expire()
      } finally {
        refreshing = null
      }
    })()
    return refreshing
  }

  /**
   * Follows the run answering the conversation's last message, begun by
   * another page. `fresh`: just asked, so its run may be yet to start.
   */
  async function join (fresh = false) {
    const waiting = () => !running.value && messages.value.at(-1)?.role === 'user'
    if (joining.value || !waiting()) return
    const started = epoch
    const asked = revision.value
    let valid = () => started === epoch
    let id
    joining.value = true
    try {
      for (const after of fresh ? JOIN_AFTER_MS : [0]) {
        if (after) await wait(after)
        if (!valid() || !waiting() || revision.value !== asked) return
        const { runs } = await api().chatRuns()
        id = (Array.isArray(runs) ? runs : []).findLast((r) => ['starting', 'in_progress'].includes(r.status))?.run_id
        if (id) break
      }
      if (!id || !valid() || !waiting() || revision.value !== asked) return
      running.value = true
    } catch {
      return
    } finally {
      if (valid()) joining.value = false
    }
    steps.value = []
    streaming.value = ''
    thinking.value = ''
    error.value = null
    runId = id
    const mine = joined = {}
    valid = () => started === epoch && joined === mine
    try {
      const answer = await follow(id, valid)
      if (!valid() || answer === null) return
      // Whoever asked saves the answer, unless their page has gone.
      for (let i = 0; i < SAVE_GRACE_S; i++) {
        if (await pull(valid) || !valid()) return
        await wait(1000)
        if (!valid()) return
      }
      const said = await saidBy(id, answer)
      if (valid()) await save([...messages.value, { role: 'assistant', ...said }], id)
    } catch (err) {
      if (valid()) fail(err)
    } finally {
      if (valid()) {
        letGo()
        loadProposals()
      }
    }
  }

  /** What is kept of run `id`'s `answer`, just followed. */
  async function saidBy (id, answer) {
    const known = await chatFeatures()
    return {
      content: answer,
      ...(known.has('thinking') && thinking.value ? { thinking: thinking.value } : {}),
      // A node that sets proposals aside with their answer keeps the run that wrote it.
      ...(known.has('proposal_set_aside') ? { run_id: id } : {})
    }
  }

  /** Saves `next` as the conversation. Resolves whether it was saved. */
  async function save (next, completedRunId) {
    const started = epoch
    try {
      const data = await api().saveChatHistory({
        speaker_id: speakerId.value ?? useSessionStore().speakerId,
        revision: revision.value ?? 0,
        messages: next,
        completed_run_id: completedRunId
      })
      if (started !== epoch) return false
      revision.value = data.revision
      messages.value = next
      changedElsewhere.value = false
      return true
    } catch (err) {
      if (started !== epoch) return false
      if (err?.status === 409) {
        await load({ joins: false })
        // Another page that followed this run saved its answer first.
        if (started === epoch && completedRunId && completedRun === completedRunId) return true
        error.value = { kind: 'conflict', status: 409, message: 'The conversation changed in another tab' }
      } else {
        fail(err)
      }
      return false
    }
  }

  function step (event) {
    if (event.type === 'tool_call') {
      steps.value = [...steps.value, { tool: event.tool, description: event.description ?? '', result: null }]
    } else if (event.type === 'tool_result') {
      const list = [...steps.value]
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].tool === event.tool && list[i].result === null) {
          list[i] = { ...list[i], result: event.result ?? '' }
          break
        }
      }
      steps.value = list
    }
  }

  // The run last started, so Stop can cancel it on the node.
  let runId = null
  // The node's chat features (`run_cancel`, `stake_confirmation`, `answer_versions`), from `/api/chat/runs`; asked once.
  let features = null
  const chatFeatures = () => {
    features ??= api().chatRuns().then(
      (data) => new Set(Array.isArray(data?.features) ? data.features : []),
      () => { features = null; return new Set() })
    return features
  }

  /** Asks the node to stop run `id`, where it can. Best effort: never rejects. */
  async function cancel (id) {
    runId = null
    try {
      if ((await chatFeatures()).has('run_cancel')) await api().cancelChat(id)
    } catch {}
  }

  // Whether references can be taken from the node's own proposals, and from those of its review queue.
  const referenceEdits = ref({ own: false, queued: false })
  /** Whether the node lets the speaker take references from `proposal` before staking it. */
  const canEditReferences = (proposal) => referenceEdits.value[proposal.queued ? 'queued' : 'own']

  // Whether the node has no review queue, so it is not asked for one again.
  let noQueue = false
  /** The review queue's setting and waiting proposals, null on a node without one, or undefined when it could not be read. */
  async function readQueue () {
    if (noQueue) return null
    try {
      const { conversation_id, review: on, reference_edits: references, entries } = await api().stakeQueue()
      const waiting = (Array.isArray(entries) ? entries : []).filter((e) => e.status !== 'staked')
      return { review: Boolean(on), references: Boolean(references), proposals: waiting.map((e) => fromQueue(e, conversation_id)) }
    } catch (err) {
      if (err?.kind === 'auth') throw err
      return err?.status === 404 ? null : undefined
    }
  }

  /**
   * Reads the stakes awaiting the speaker, where the node proposes them: those
   * of runs with `confirm_stakes`, then those of the review queue, which also
   * takes a recording's on a node with both. Never rejects.
   */
  async function loadProposals () {
    const started = epoch
    const known = await chatFeatures()
    if (started !== epoch) return
    thinks.value = known.has('thinking')
    keepsChats.value = known.has('conversations')
    tellsChanges.value = known.has('chat_events')
    const confirms = known.has('stake_confirmation')
    if (confirms) confirmsStakes.value = true
    try {
      const [data, queue] = await Promise.all([confirms ? api().chatProposals() : null, readQueue()])
      if (started === epoch) {
        referenceEdits.value = {
          own: known.has('proposal_reference_edits'),
          queued: queue === undefined ? referenceEdits.value.queued : Boolean(queue?.references)
        }
        const queued = queue === undefined ? every.value.filter((p) => p.queued) : queue?.proposals ?? []
        every.value = [...(Array.isArray(data?.proposals) ? data.proposals : []), ...queued]
        if (queue !== undefined) {
          noQueue = !queue
          review.value = queue?.review ?? null
          confirmsStakes.value = confirms || Boolean(queue?.review)
        }
        // Edits kept for proposals no longer waiting (staked or discarded elsewhere) go.
        keepOnly(every.value.map((p) => p.id))
        finishDiscards()
      }
    } catch (err) {
      if (started === epoch && err?.kind === 'auth') useSessionStore().expire()
    }
  }

  /**
   * The proposals in reading order, `{ proposal, depth }`: each after the one
   * it replies to (when that one waits too), one level further in.
   */
  const proposalTree = computed(() => {
    const waiting = new Map(proposals.value.map((p) => [p.id, p]))
    const parentOf = (p) => {
      const id = linkedProposal(p.reply_to)
      return id && id !== p.id && waiting.has(id) ? id : null
    }
    const children = new Map()
    for (const p of proposals.value) {
      const parent = parentOf(p)
      if (parent) children.set(parent, [...(children.get(parent) ?? []), p])
    }
    const out = []
    const seen = new Set()
    const walk = (p, depth) => {
      if (seen.has(p.id)) return
      seen.add(p.id)
      out.push({ proposal: p, depth })
      for (const child of children.get(p.id) ?? []) walk(child, depth + 1)
    }
    for (const p of proposals.value) if (!parentOf(p)) walk(p, 0)
    // A loop of replies (which the node refuses) still shows each once.
    for (const p of proposals.value) walk(p, 0)
    return out
  })

  function propose (proposal) {
    if (!proposal?.id || every.value.some((p) => p.id === proposal.id)) return
    every.value = [...every.value, proposal]
  }

  // Iris revised a proposal in place (same id), or withdrew it.
  function revised (proposal) {
    if (!proposal?.id) return
    every.value = every.value.map((p) => (p.id === proposal.id ? proposal : p))
  }
  function withdrawn (id) {
    every.value = every.value.filter((p) => p.id !== id)
  }

  async function decide (id, act) {
    if (deciding.value[id]) return null
    const started = epoch
    deciding.value = { ...deciding.value, [id]: true }
    const { [id]: _was, ...others } = proposalErrors.value
    proposalErrors.value = others
    try {
      const data = await act()
      if (started !== epoch) return null
      every.value = every.value.filter((p) => p.id !== id)
      keepEdits(id, null, false)
      // Proposals linked to it were rewritten on the node (to the stake, or unlinked).
      if (every.value.some((p) => linksTo(p, id))) loadProposals()
      return data
    } catch (err) {
      if (started !== epoch) return null
      if (err?.kind === 'auth') useSessionStore().expire()
      const still = err?.status === 409 && err?.data?.proposal?.status === 'pending' ? err.data.proposal : null
      // Already staked or discarded elsewhere: it no longer waits here.
      if (!still && (err?.status === 404 || err?.status === 409)) every.value = every.value.filter((p) => p.id !== id)
      else {
        if (still) revised(still)
        // The queue refuses one changed or gone elsewhere: show it as it is now.
        else if (err?.status === 400 && every.value.find((p) => p.id === id)?.queued) await loadProposals()
        if (started !== epoch) return null
        proposalErrors.value = { ...proposalErrors.value, [id]: err?.message || 'Could not save' }
      }
      return null
    } finally {
      if (started === epoch) {
        const { [id]: _done, ...rest } = deciding.value
        deciding.value = rest
      }
    }
  }

  // How each shown proposal stakes itself, with the edits made to it there (StakeProposal registers it).
  const stakers = new Map()
  /** Registers how proposal `id` stakes itself; returns the call that removes it. */
  function registerStaker (id, fn) {
    stakers.set(id, fn)
    return () => { if (stakers.get(id) === fn) stakers.delete(id) }
  }
  const stakingAll = ref(false)
  /**
   * Stakes every waiting proposal, each as shown (with its edits), a reply after the
   * proposal it replies to. One the node refuses keeps its error and stays; the rest go on.
   */
  async function stakeAll () {
    if (stakingAll.value) return
    stakingAll.value = true
    const started = epoch
    const tried = new Set()
    try {
      await settleDiscard()
      for (;;) {
        const waiting = new Set(proposals.value.map((p) => p.id))
        const next = proposalTree.value.map(({ proposal }) => proposal)
          .find((p) => !tried.has(p.id) && !waiting.has(linkedProposal(p.reply_to)))
        if (!next || started !== epoch) break
        tried.add(next.id)
        const staker = stakers.get(next.id)
        const entry = staker ? await staker() : await stakeProposal(next.id)
        // Its replies now name the stake: read them as rewritten before staking them.
        if (entry && every.value.some((p) => linksTo(p, next.id))) {
          await loadProposals()
          // And let their cards take the rewritten links up.
          await nextTick()
        }
      }
    } finally {
      if (started === epoch) stakingAll.value = false
    }
  }

  /** Stakes proposal `id`, with `edits` to its fields. Resolves the saved entry, or null. */
  const stakeProposal = async (id, edits) => {
    const proposal = every.value.find((p) => p.id === id)
    const act = proposal?.queued ? () => stakeQueued(proposal, edits) : () => api().stakeProposal(id, edits)
    return (await decide(id, act))?.entry ?? null
  }

  /** Saves `edits` to a proposal of the review queue, then stakes it as it then reads. */
  async function stakeQueued (proposal, edits) {
    const { id, conversation_id } = proposal
    let now = proposal
    if (edits) {
      now = { ...proposal, ...edits }
      const saved = await api().editQueuedStake(id, { ...now, original: proposal })
      now = { ...now, thought: saved.thought, verity: saved.verity, valence: saved.valence }
      revised(now)
    }
    const { result } = await api().approveQueuedStake(id, { ...now, conversation_id })
    return { entry: { id: result.record_ids[0] } }
  }

  const hide = (ids) => {
    hidden.value = ids
    keepDiscards(ids)
  }

  // The discards the node is being told of, by proposal id, and the last of them.
  const settling = new Set()
  let settled = Promise.resolve(true)

  /** Offers to undo the discard of proposals `ids`, hidden now; one offered before is final. */
  function offerUndo (ids) {
    settleDiscard()
    removed.value = null
    hide([...hidden.value, ...ids])
    discarded.value = ids
  }

  /** Brings back the proposals just discarded. */
  function undoDiscard () {
    const back = discarded.value ?? []
    discarded.value = null
    hide(hidden.value.filter((id) => !back.includes(id)))
  }

  /**
   * Ends the offer to undo and tells the node of the discard, so what follows
   * (a message, a stake) finds it done. Resolves whether the node discarded
   * all; one it did not is shown again, with why.
   */
  function settleDiscard () {
    const ids = discarded.value
    if (ids) {
      discarded.value = null
      tellDiscards(ids)
    }
    return settled
  }

  function tellDiscards (ids) {
    for (const id of ids) settling.add(id)
    const before = settled
    settled = discardOnNode(ids).then(async (gone) => (await before) && gone)
    // Only what is still being told counts against the next.
    const mine = settled
    mine.then(() => { if (settled === mine) settled = Promise.resolve(true) })
  }

  async function discardOnNode (ids) {
    const started = epoch
    const going = every.value.filter((p) => ids.includes(p.id))
    const gone = await Promise.all(going.filter((p) => !p.queued).map((p) => decide(p.id, () => api().discardProposal(p.id))))
    if (started !== epoch) return false
    const cleared = !going.some((p) => p.queued) || await clearQueue(ids)
    if (started !== epoch) return false
    // Those that referred to one read as the node rewrote them.
    if (proposals.value.some((p) => ids.some((id) => linksTo(p, id)))) await loadProposals()
    if (started !== epoch) return false
    for (const id of ids) settling.delete(id)
    hide(hidden.value.filter((id) => !ids.includes(id)))
    return cleared && gone.every(Boolean)
  }

  /** Empties the review queue, which discards only all it holds, unless it now holds more than `ids`. */
  async function clearQueue (ids) {
    const started = epoch
    try {
      const now = await readQueue()
      if (started !== epoch) return false
      if (now?.proposals.some((p) => !ids.includes(p.id))) {
        every.value = [...every.value.filter((p) => !p.queued), ...now.proposals]
        return false
      }
      await api().clearStakeQueue()
    } catch (err) {
      if (started === epoch) fail(err)
      return false
    }
    if (started !== epoch) return false
    every.value = every.value.filter((p) => !p.queued)
    keepOnly(every.value.map((p) => p.id))
    return true
  }

  /** Tells the node of discards left from a visit that ended before it was told. */
  function finishDiscards () {
    if (!undoesDiscards) return
    const open = (id) => settling.has(id) || Boolean(discarded.value?.includes(id))
    const kept = [...new Set([...hidden.value, ...keptDiscards()])]
      .filter((id) => open(id) || every.value.some((p) => p.id === id))
    if (kept.length || hidden.value.length) hide(kept)
    const left = kept.filter((id) => !open(id))
    if (left.length) tellDiscards(left)
  }

  /** Discards proposal `id`, on offer to undo where the store does that. Resolves whether it was. */
  async function discardProposal (id) {
    if (!undoesDiscards) return Boolean(await decide(id, () => api().discardProposal(id)))
    offerUndo([id])
    return true
  }

  /** Discards every waiting proposal, on offer to undo. */
  const discardAll = () => offerUndo(proposals.value.map((p) => p.id))

  /** Has the node ask before staking what Iris proposes, where it has a review queue. */
  async function askFirst () {
    const started = epoch
    try {
      await api().setStakeReview(true)
      if (started === epoch) await loadProposals()
    } catch (err) {
      if (started === epoch) fail(err)
    }
  }

  /** Resolves the answer of run `id`, over the websocket while it lasts, or null when it was stopped. */
  async function follow (id, valid) {
    const result = await followRun({
      url: runSocketUrl(socketPath, id),
      status: () => api().chatStatus(id),
      valid,
      onSocket: (ws, done) => { if (ws || socket === done) socket = ws },
      onEvent: (event) => {
        if (event.type === 'stake_proposed') propose(event.proposal)
        else if (event.type === 'proposal_revised') revised(event.proposal)
        else if (event.type === 'proposal_withdrawn') withdrawn(event.id)
        else if (event.type === 'content_delta') streaming.value += event.delta ?? ''
        else if (event.type === 'reasoning_delta') thinking.value += event.delta ?? ''
        // A new answer starts over (a retried response phase).
        else if (event.type === 'response_phase_start') streaming.value = ''
        else step(event)
      }
    })
    return result && responseOf(result)
  }

  /**
   * Runs `prompt` after `history`, saving the answer after them. With
   * `ask`, the model is asked that instead of `prompt` (which is still what
   * is saved); `versions` are the earlier answers to keep with the new one
   * (see `regenerate`); `restore`, an answer to put back if none comes;
   * `recordingId`, the document the node is to review as a recording.
   */
  async function run (prompt, history, preparationToken, { ask, versions, restore, recordingId } = {}) {
    const started = epoch
    const valid = () => started === epoch
    running.value = true
    steps.value = []
    streaming.value = ''
    thinking.value = ''
    error.value = null
    runId = null
    try {
      // Asking a node that cannot think would be refused, or dropped.
      if (thinks.value === null) thinks.value = (await chatFeatures()).has('thinking')
      if (!valid()) return
      // The agent is to know what was discarded before it answers.
      await settleDiscard()
      if (!valid()) return
      // A backend that must wait first asks `valid` before it starts anything.
      const { run_id: id } = await api().chatRun({
        prompt: ask ?? prompt,
        // The model reads what was said, not how it was thought.
        history: history.map(({ role, content }) => ({ role, content })),
        preparation_token: preparationToken,
        recording_id: recordingId,
        // Read from the message, so asking it again loads them again.
        threads: splitReferences(prompt).references.filter((r) => r.thread).map(({ id, peer_id }) => ({ id, peer_id })),
        ...(thinks.value ? { enable_thinking: useSettingsStore().thinkFirst } : {})
      }, valid)
      if (!valid()) return id && cancel(id)
      runId = id
      const answer = await follow(id, valid)
      // The run's proposals, also where its events did not arrive (polling).
      if (valid()) loadProposals()
      if (!valid() || answer === null) return
      const said = await saidBy(id, answer)
      if (!valid()) return
      const reply = { role: 'assistant', ...said, ...(versions ? { versions: [...versions, said].slice(-MAX_VERSIONS) } : {}) }
      if (await save([...history, { role: 'user', content: prompt }, reply], id)) restore = null
    } catch (err) {
      if (valid()) fail(err)
    } finally {
      // No new answer (stopped, or failed): the one it was to replace stays.
      if (valid() && restore && messages.value.length === history.length + 1) {
        await save([...history, { role: 'user', content: prompt }, restore])
        // Its proposals, set aside for the new answer, wait again.
        if (valid() && restore.run_id) await showProposalsOf(restore.run_id, [])
      }
      if (valid()) {
        running.value = false
        streaming.value = ''
        thinking.value = ''
      }
    }
  }

  /** Sends `text` and waits for the answer. Resolves whether it was sent. */
  /**
   * Tells the node the edits made here to each waiting proposal (none clears
   * those it kept), so Iris revises a proposal as the Speaker sees it. A node
   * that cannot keep them leaves them here only.
   */
  async function shareEdits () {
    await Promise.all(proposals.value.filter((p) => !p.queued).map(async (p) => {
      const edits = keptEdits(p.id)?.edits ?? {}
      const known = p.speaker_edits ?? {}
      if (JSON.stringify(edits) === JSON.stringify(known)) return
      try {
        const { proposal } = await api().noteProposalEdits(p.id, edits)
        if (proposal?.id) every.value = every.value.map((q) => (q.id === p.id ? { ...q, speaker_edits: proposal.speaker_edits ?? {} } : q))
      } catch {}
    }))
  }

  async function send (text, { recordingId } = {}) {
    if (!String(text ?? '').trim() || running.value) return false
    // Asked in Rhizome's own words, a recording's review takes no attachments.
    const prompt = recordingId ? text : withReferences(text, attached.value)
    const history = messages.value
    removed.value = null
    running.value = true
    const saved = await save([...history, { role: 'user', content: prompt }])
    if (!saved) {
      running.value = false
      return false
    }
    if (!recordingId) attached.value = []
    await shareEdits()
    await run(prompt, history, undefined, { recordingId })
    return true
  }

  /**
   * Asks Iris to propose stakes from recording `doc` (its transcript among the
   * documents), in Rhizome's own words, by which it knows the request when it
   * is asked again. Resolves whether it was sent.
   */
  const reviewRecording = (doc) =>
    send(`Review my completed recording, "${doc.name}", and propose relevant FourThought stakes.`, { recordingId: doc.id })

  /**
   * Points the next message at a thought (`{ id, peer_id?, type, thought }`),
   * once; with `thread`, at the whole thread it is in.
   */
  function attach (entry) {
    const id = String(entry.peer_id ? entry.stake_id || entry.id : entry.id)
    const peerId = entry.peer_id ?? null
    const same = (r) => r.id === id && r.peer_id === peerId
    if (attached.value.some((r) => same(r) && (r.thread || !entry.thread))) return
    const reference = { id, peer_id: peerId, type: entry.type ?? null, thought: String(entry.thought ?? ''), ...(entry.thread ? { thread: true } : {}) }
    // The thread takes the place of its thought alone.
    attached.value = attached.value.some(same) ? attached.value.map((r) => (same(r) ? reference : r)) : [...attached.value, reference]
  }

  /**
   * Points the next message at the whole thread of `entry`, where the node can
   * load one for an answer (`thread_references`); elsewhere at `entry` alone.
   */
  async function attachThread (entry) {
    const started = epoch
    const thread = (await chatFeatures()).has('thread_references')
    if (started === epoch) attach({ ...entry, thread })
  }

  /** Stops pointing the next message at the thought `id` (from `peerId`). */
  function detach (id, peerId = null) {
    attached.value = attached.value.filter((r) => !(r.id === String(id) && r.peer_id === peerId))
  }

  /**
   * Brings the thread of thought `id` (from `peerId` when set) into the
   * conversation, as Rhizome's "Discuss in chat" does: the node prepares the
   * thread for this revision, the prompt it returns is saved as the next
   * message, and the run carries the one-use preparation token. Resolves
   * whether the run started; a failure is left in `error`.
   */
  async function discuss (id, peerId = null, again = {}) {
    if (running.value) return false
    if (!loaded.value) await load()
    if (!loaded.value) return false
    const started = epoch
    running.value = true
    error.value = null
    steps.value = []
    let prepared
    try {
      prepared = await api().chatThreadContext({ id, peer_id: peerId, revision: revision.value ?? 0 })
    } catch (err) {
      if (started === epoch) {
        running.value = false
        if (err?.status === 409) await load({ joins: false })
        fail(err)
      }
      return false
    }
    if (started !== epoch) return false
    const history = messages.value
    const saved = await save([...history, { role: 'user', content: prepared.prompt }])
    if (!saved) {
      running.value = false
      return false
    }
    run(prepared.prompt, history, prepared.preparation_token, { versions: again.versions, restore: again.restore })
    return true
  }

  /**
   * Asks `prompt` again as message `index`, dropping that message and all
   * after it. A thread integration is prepared by the node again. Resolves
   * whether the run started.
   */
  async function resend (index, prompt, again = {}) {
    const history = messages.value.slice(0, index)
    removed.value = null
    const thread = threadRequest(prompt)
    running.value = true
    const saved = await save(thread ? history : [...history, { role: 'user', content: prompt }])
    running.value = false
    if (!saved) return false
    if (thread) return discuss(thread.id, thread.peerId, again)
    running.value = true
    run(prompt, history, undefined, again)
    return true
  }

  // The answers to one question are its `versions` (`{ content, thinking? }`), the shown one among them.
  const versionsOf = (message) =>
    message.versions?.length
      ? message.versions
      : [{ content: message.content, ...(message.thinking ? { thinking: message.thinking } : {}), ...(message.run_id ? { run_id: message.run_id } : {}) }]
  const runsOf = (message) => [...new Set([message?.run_id, ...(message?.versions ?? []).map((v) => v.run_id)].filter(Boolean))]

  /**
   * Makes run `show`'s proposals wait again and sets aside those of runs
   * `aside`, where the node can (`proposal_set_aside`): the proposals waiting
   * are the shown answer's. Resolves whether it did.
   */
  async function showProposalsOf (show, aside) {
    if (!show && !aside.length) return false
    const started = epoch
    try {
      if (!(await chatFeatures()).has('proposal_set_aside')) return false
      await settleDiscard()
      if (started !== epoch) return false
      const data = await api().showProposalRun(show, aside)
      if (started === epoch && Array.isArray(data?.proposals)) {
        every.value = [...data.proposals, ...every.value.filter((p) => p.queued)]
      }
      return true
    } catch (err) {
      if (err?.kind === 'auth') useSessionStore().expire()
      return false
    }
  }

  /**
   * Answers the question before answer `index` again, in place of that
   * answer and what follows; the earlier answers stay with the new one
   * (`showVersion`). With `hint` (as "more concisely"), the model is asked
   * for that too; a thread's integration is only answered again.
   */
  async function regenerate (index, hint = '') {
    const question = messages.value[index - 1]
    const answer = messages.value[index]
    if (running.value || answer?.role !== 'assistant' || question?.role !== 'user') return false
    const asked = String(hint ?? '').trim()
    // A node that keeps them (`answer_versions`) keeps the earlier answers too.
    const keeps = (await chatFeatures()).has('answer_versions')
    if (running.value) return false
    // What it proposed goes aside with it, so the new answer starts afresh; showing it again brings them back.
    await showProposalsOf(null, runsOf(answer))
    if (running.value) return false
    return resend(index - 1, question.content, {
      ...(keeps ? { versions: versionsOf(answer) } : {}),
      restore: answer,
      ...(asked && !threadRequest(question.content) ? { ask: `${question.content}\n\n(${asked})` } : {}),
    })
  }

  /** Shows answer `index`'s version `version` in its place; the conversation goes on from it. */
  async function showVersion (index, version) {
    const answer = messages.value[index]
    const chosen = answer?.versions?.[version]
    if (running.value || !chosen) return false
    const { thinking: _thinking, run_id: _run, ...rest } = answer
    const shown = {
      ...rest,
      content: chosen.content,
      ...(chosen.thinking ? { thinking: chosen.thinking } : {}),
      ...(chosen.run_id ? { run_id: chosen.run_id } : {})
    }
    if (!(await save(messages.value.map((m, i) => (i === index ? shown : m))))) return false
    // The proposals waiting are the shown answer's.
    await showProposalsOf(chosen.run_id, runsOf(answer).filter((run) => run !== chosen.run_id))
    return true
  }

  /**
   * Sends `text` in place of message `index` (one of the speaker's), dropping
   * what came after it, referring to `references` (`{ id, peer_id, type,
   * thought }`), or to the thoughts it referred to when not given.
   */
  async function edit (index, text, references) {
    const message = messages.value[index]
    if (running.value || message?.role !== 'user' || !String(text ?? '').trim()) return false
    return resend(index, withReferences(text, references ?? splitReferences(message.content).references))
  }

  // What undoing the last deletion shows of the proposals: `{ show, aside }` run ids.
  let removedProposals = null

  /**
   * Deletes message `index`: one of the speaker's goes with the answer to it,
   * and an answer with other versions loses only the one shown, a
   * neighbour shown in its place. What the deleted answers proposed is set
   * aside. `undoRemove()` puts the conversation, and those proposals, back as
   * they were. Resolves whether it was deleted.
   */
  async function remove (index) {
    const before = messages.value
    const message = before[index]
    if (running.value || !message) return false
    if (message.role === 'assistant' && message.versions?.length > 1) {
      const at = Math.max(0, message.versions.findIndex((v) => v.content === message.content))
      const gone = message.versions[at]
      const versions = message.versions.filter((_, i) => i !== at)
      const next = versions[Math.min(at, versions.length - 1)]
      const { thinking: _thinking, run_id: _run, ...rest } = message
      const shown = { ...rest, content: next.content, versions, ...(next.thinking ? { thinking: next.thinking } : {}), ...(next.run_id ? { run_id: next.run_id } : {}) }
      if (!(await save(before.map((m, i) => (i === index ? shown : m))))) return false
      settleDiscard()
      removed.value = before
      removedProposals = { show: gone.run_id ?? null, aside: next.run_id ? [next.run_id] : [] }
      await showProposalsOf(next.run_id ?? null, gone.run_id ? [gone.run_id] : [])
      return true
    }
    const count = message.role === 'user' && before[index + 1]?.role === 'assistant' ? 2 : 1
    const deleted = before.slice(index, index + count)
    if (!(await save([...before.slice(0, index), ...before.slice(index + count)]))) return false
    settleDiscard()
    removed.value = before
    const answer = deleted.find((m) => m.role === 'assistant')
    removedProposals = { show: answer?.run_id ?? null, aside: [] }
    await showProposalsOf(null, deleted.flatMap(runsOf))
    return true
  }

  /** Puts back what the last `remove()` deleted, and the proposals it set aside. */
  async function undoRemove () {
    const before = removed.value
    if (running.value || !before) return false
    removed.value = null
    const proposalsBack = removedProposals
    removedProposals = null
    const saved = await save(before)
    if (saved && proposalsBack) await showProposalsOf(proposalsBack.show, proposalsBack.aside)
    return saved
  }

  /** Runs the conversation's last message again, when it has no answer. */
  async function retry () {
    const last = messages.value.at(-1)
    if (running.value || last?.role !== 'user') return
    await run(last.content, messages.value.slice(0, -1))
  }

  /**
   * Stops waiting for the answer and takes the unanswered message back, for
   * a send made by mistake. A node with `run_cancel` stops the run; an older
   * one may still finish it, and its answer is dropped. Reads the conversation again
   * first, in case the stop came while the message was being saved.
   * Resolves the text taken back, or null.
   */
  async function stop () {
    if (!running.value) return null
    epoch++
    joined = null
    if (runId) cancel(runId)
    try { socket?.close() } catch {}
    socket = null
    running.value = false
    joining.value = false
    steps.value = []
    streaming.value = ''
    thinking.value = ''
    // Its run may be a moment in stopping: not to be joined.
    await load({ joins: false })
    const last = messages.value.at(-1)
    if (last?.role !== 'user') return null
    return (await save(messages.value.slice(0, -1))) ? last.content : null
  }

  /** Clears the conversation on the node. */
  async function clear () {
    if (running.value) return false
    error.value = null
    steps.value = []
    removed.value = null
    return save([])
  }

  function reset () {
    epoch++
    features = null
    thinks.value = null
    keepsChats.value = false
    tellsChanges.value = false
    changedElsewhere.value = false
    joining.value = false
    completedRun = null
    joined = null
    refreshAgain = false
    streaming.value = ''
    thinking.value = ''
    every.value = []
    hidden.value = []
    discarded.value = null
    settling.clear()
    settled = Promise.resolve(true)
    confirmsStakes.value = null
    review.value = null
    referenceEdits.value = { own: false, queued: false }
    noQueue = false
    deciding.value = {}
    proposalErrors.value = {}
    stakingAll.value = false
    runId = null
    try { socket?.close() } catch {}
    socket = null
    messages.value = []
    removed.value = null
    revision.value = null
    speakerId.value = null
    loaded.value = false
    loading.value = false
    running.value = false
    steps.value = []
    error.value = null
    attached.value = []
  }

  return {
    messages, revision, loaded, loading, running, joining, changedElsewhere, tellsChanges, refresh, steps, streaming, thinking, thinks, keepsChats, error, attached, attach, attachThread, detach,
    keepEdits, keptEdits, canEditReferences, proposals, proposalTree, confirmsStakes, registerStaker, stakeAll, stakingAll, deciding, proposalErrors,
    load, send, reviewRecording, discuss, retry, stop, clear, reset, loadProposals, stakeProposal, discardProposal, discardAll, discarded, undoDiscard, settleDiscard, review, askFirst,
    removed, regenerate, showVersion, edit, remove, undoRemove
  }
})

/** The conversation with the node's own agent, Iris. */
export const useChatStore = createChatStore('chat', { api: useRhizome, socketPath: '/ws/chat/' })

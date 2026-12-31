import { nextTick, watch } from 'vue'
import { createChatStore } from 'src/stores/chat.js'
import { createDocumentsStore } from 'src/stores/chat-documents.js'
import { createEventsStore } from 'src/stores/node-events.js'
import { CONVERSATION, useHealthApi } from '../api.js'
import { PREFIX } from '../prefix.js'
import { useSetAsideStore } from './set-aside.js'

export const NURSE_SOCKET = `${PREFIX}/ws/nurse/`

// The run under way for a field on the page, if any. Only one Nurse run goes
// at a time, so what a run proposed can be told from what was there before.
let quietRun = null

/** Self-Health's Nurse under the names the shared chat uses. */
const backend = () => {
  const api = useHealthApi()
  return {
    chatHistory: api.nurseHistory,
    saveChatHistory: api.saveNurseHistory,
    // Only the run that answers the conversation: another is for a field on the page.
    async chatRuns () {
      const [{ features = [], runs = [] }, conversation] = await Promise.all([api.runs('nurse'), api.conversation()])
      return { features: [...features, ...conversation.features], runs: runs.filter((r) => r.run_id === conversation.answering) }
    },
    chatStatus: (id) => api.status('nurse', id),
    cancelChat: (id) => api.cancel('nurse', id),
    async chatRun ({ prompt, history, recording_id, enable_thinking }, valid) {
      while (quietRun && valid()) await quietRun.catch(() => {})
      // Stopped, or another account's turn, since: nothing is to be asked.
      if (!valid()) return { run_id: null }
      // The Nurse is to know what was put away before it answers.
      await useSetAsideStore().settle()
      if (!valid()) return { run_id: null }
      const run_id = await api.run('nurse', {
        prompt,
        conversation: true,
        ...(recording_id ? { recording_id } : {}),
        // Asked for only where Self-Health says its Nurse can (feature `thinking`).
        agent_kwargs: { history, conversation_id: CONVERSATION, ...(enable_thinking === undefined ? {} : { enable_thinking }) }
      })
      return { run_id }
    },
    chatDocuments: api.documents,
    addChatDocument: api.addDocument,
    removeChatDocument: api.removeDocument,
    clearChatDocuments: api.clearDocuments,
    async stakeQueue () {
      const { review, reference_edits, dismissals, entries } = await api.proposals()
      return {
        conversation_id: CONVERSATION,
        review,
        reference_edits,
        entries: useSetAsideStore().shown(entries, dismissals)
          .filter((e) => e.kind !== 'definition')
          // A reading is drawn by its `kind`, with what it measures.
          .map((e) => ({ ...e, payload: { ...e.payload, kind: e.kind, definition: e.definition } }))
      }
    },
    editQueuedStake: api.editProposal,
    approveQueuedStake: api.approve,
    async discardProposal (id) {
      useSetAsideStore().hide(id)
      return { hidden: true }
    }
  }
}

/**
 * The conversation with the Nurse. What it proposes is about the person's
 * health, so edits to it are not kept in the browser. "Not now" puts one away,
 * with an undo of its own (`useSetAsideStore`).
 */
export const useNurseStore = createChatStore('health-nurse', { api: backend, socketPath: NURSE_SOCKET, keepsEdits: false, undoesDiscards: false })

/** Says when the conversation changes, where Self-Health does (`chat_events`). */
export const useNurseEventsStore = createEventsStore('health-nurse-events', {
  path: `${PREFIX}/ws/nurse-events`,
  offered: async () => (await useHealthApi().conversation()).features.includes('chat_events')
})

export const useNurseDocumentsStore = createDocumentsStore('health-nurse-documents', { api: backend })

/** Resolves once the conversation has no run under way. */
async function conversationIdle () {
  const nurse = useNurseStore()
  while (nurse.running) {
    await new Promise((resolve) => {
      const stop = watch(() => nurse.running, () => { stop(); resolve() })
    })
    await nextTick()
  }
}

let line = Promise.resolve()

/**
 * Runs `job`, a Nurse run outside the conversation, once every one before it
 * and the conversation's own have ended. Resolves null, without running it,
 * once `valid()` is false.
 */
export function quietly (job, valid) {
  const turn = line.then(async () => {
    if (!valid()) return null
    await conversationIdle()
    if (!valid()) return null
    const run = job()
    quietRun = run
    try {
      return await run
    } finally {
      // Another account's may have begun since.
      if (quietRun === run) quietRun = null
    }
  })
  line = turn.catch(() => {})
  return turn
}

/** Forgets the runs waiting for one that belonged to the last account. */
export function resetQueue () {
  line = Promise.resolve()
  quietRun = null
}

import { useRequester } from 'src/services/rhizome/index.js'
import { inferenceCalls } from 'src/services/rhizome/inference.js'
import { sameValue } from 'src/utils/proposal-references.js'
import { PREFIX } from './prefix.js'

/**
 * The conversation Jot has with the Nurse. Self-Health keeps each account's
 * proposals apart already, so one id follows the person between devices.
 */
export const CONVERSATION = 'jot-health-conversation'

const at = encodeURIComponent

/** `requester`, with an answer that is not JSON a failure: without Self-Health behind it, the address may answer with a page. */
const answering = (requester) => Object.fromEntries(['get', 'post', 'put', 'del', 'upload'].map((name) => [name, async (...args) => {
  const data = await requester[name](...args)
  if (typeof data?.raw === 'string') throw { kind: 'server', status: 502, message: 'Self-Health did not answer' }
  return data
}]))

/** Self-Health's API, for the signed-in account. */
export function useHealthApi () {
  const { get, post, put, del, upload } = answering(useRequester(PREFIX))
  return {
    // Self-Health's own model settings, apart from Iris's.
    ...inferenceCalls({ get, put, post, del }),
    account: () => get('/api/account'),
    // `{ account_id, inference: { available, reason, can_configure }, models, account }`. Makes the account's workspace.
    state: () => get('/api/self-health/account-state'),
    // `[{ tag, description, unit, category, chart_defaults_json, reading_count }]`, most readings first.
    definitions: async () => (await get('/api/dashboard/trackable_defs')).defs,
    createDefinition: ({ tag, description, unit, category, chart_defaults }) =>
      post('/api/dashboard/trackable_defs', { tag, description, unit, category, chart_defaults }),
    // Newest first, at most 200. `type` is statement, reflection, prediction, or question.
    entries: async (query = {}) => (await get('/api/dashboard/trackables', { limit: 200, ...query })).entries,
    // `{ definition, points: [{ id, timestamp, recorded_at, value, chart }], truncated }`, oldest first.
    history: (tag) => get('/api/dashboard/trackable_history', { tag }),
    // `[{ filename, timestamp, status }]`, newest first.
    reports: async () => (await get('/api/dashboard/daily_report/history')).reports,
    // `{ report, metadata, persistence, filename }`, the latest without a filename; `report` is null before the first.
    report: (filename) => get('/api/dashboard/daily_report/latest', filename ? { filename } : undefined),
    retryReport: (filename) => post('/api/dashboard/daily_report/retry', { filename }),
    // `{ active_version, draft, versions }`; the case study's text is in `document`.
    versions: () => get('/api/specialist/versions'),
    document: async (version) => (await get('/api/specialist/document', version ? { version } : undefined)).bundle,
    // `action` is 'approve' or 'dismiss'.
    review: (action, version, expected_active) => post(`/api/specialist/${action}`, { version, expected_active }),
    restore: (version, expected_active) => post('/api/specialist/restore', { version, expected_active }),

    // `agent` is 'nurse', 'doctor', or 'specialist'. Resolves the run's id.
    run: async (agent, body = {}) => (await post(`/api/${agent}/run`, body)).run_id,
    status: (agent, id) => get(`/api/${agent}/status/${at(id)}`),
    runs: (agent) => get(`/api/${agent}/runs`),
    cancel: (agent, id) => post(`/api/${agent}/cancel/${at(id)}`, {}),

    // What the Nurse proposed: `{ review, dismissals, entries: [{ id, kind, status, payload, definition, created_at }] }`.
    proposals: () => get('/api/nurse/stakes', { conversation_id: CONVERSATION }),
    // A reading's id comes back in `entries` the first time, and in `record_ids`
    // when it was approved before; a thought's always comes in `record_ids`.
    approve: async (id, { thought, verity, valence }) => {
      const { result } = await post(`/api/nurse/stakes/${at(id)}/approve`, {
        conversation_id: CONVERSATION,
        expected_thought: thought,
        expected_scores: [verity, valence]
      })
      return { result: { ...result, record_ids: result.record_ids ?? (result.entries ?? []).map((e) => e.id) } }
    },
    // `references` goes only when changed: the ones to keep, where Self-Health takes that (`reference_edits`).
    editProposal: (id, { thought, verity, valence, references, original }) => put(`/api/nurse/stakes/${at(id)}/text`, {
      conversation_id: CONVERSATION,
      thought,
      verity,
      valence,
      original: original.thought,
      original_scores: [original.verity, original.valence],
      ...(sameValue(references, original.references) ? {} : { references })
    }),
    // Where Self-Health can (`dismissals`); doing it twice changes nothing.
    dismissProposal: (id) => post(`/api/nurse/stakes/${at(id)}/dismiss`, { conversation_id: CONVERSATION }),
    // `{ features, answering }`: the run that answers the conversation, if any. An older Self-Health has neither.
    conversation: async () => {
      try {
        return await get('/api/nurse/conversation')
      } catch (err) {
        if (err?.status === 404) return { features: [], answering: null }
        throw err
      }
    },
    nurseHistory: (since) => get('/api/nurse/history', since === undefined ? undefined : { since }),
    saveNurseHistory: ({ speaker_id, revision, messages, completed_run_id }) =>
      put('/api/nurse/history', { speaker_id, revision, messages, ...(completed_run_id ? { completed_run_id } : {}) }),
    documents: () => get('/api/nurse/documents'),
    addDocument: (file) => upload('/api/nurse/documents', file),
    removeDocument: (id) => del(`/api/nurse/documents/${at(id)}`),
    clearDocuments: () => del('/api/nurse/documents')
  }
}

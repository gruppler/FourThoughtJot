import { RhizomeError, classify } from './errors.js'

const MAX_DISTILL = 50000

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value))

/**
 * Requests over a transport, to paths under `prefix`: `{ get, post, put, del,
 * upload }`. Each resolves the response
 * `data` for a status below 400 and otherwise throws `RhizomeError` with the
 * classified kind.
 *
 * Writes (any non-GET) send `X-Rhizome-CSRF` from `getCsrf()` when it is a
 * non-empty string. A write rejected with kind `csrf` awaits
 * `refreshCsrf(epoch)` once, where `epoch` is the `getEpoch()` read with the
 * token, and is retried once with the returned token; the retry's outcome is
 * final. When the refresh yields no token, the write is not resent and the
 * original `csrf` error is thrown.
 *
 * @param {{
 *   transport: (req: { method: string, path: string, query?: object, body?: any, headers?: object }) => Promise<{ status: number, data: any }>,
 *   getCsrf: () => string | null,
 *   getEpoch?: () => number,
 *   refreshCsrf: (epoch: number) => Promise<string | null>,
 *   prefix?: string
 * }} options
 */
export function createRequester ({ transport, getCsrf, getEpoch = () => 0, refreshCsrf, prefix = '' }) {
  async function send (req, token) {
    const headers = token ? { 'X-Rhizome-CSRF': token } : {}
    const { status, data } = await transport({ ...req, path: prefix + req.path, headers })
    if (status < 400) return data
    throw new RhizomeError(classify(status, data), { status, data })
  }

  const get = (path, query) => send({ method: 'GET', path, query })

  const post = (path, body) => write('POST', path, body)
  const put = (path, body) => write('PUT', path, body)
  const del = (path, body) => write('DELETE', path, body)
  const upload = (path, file) => write('POST', path, undefined, { file })

  async function write (method, path, body, extra) {
    const req = { method, path, body, ...extra }
    // The generation is read with the token, so the retry stays with the session that started the write.
    const epoch = getEpoch()
    let rejected
    try {
      return await send(req, getCsrf())
    } catch (err) {
      if (err.kind !== 'csrf') throw err
      rejected = err
    }
    const token = await refreshCsrf(epoch)
    if (!token) throw rejected
    return send(req, token)
  }

  return { get, post, put, del, upload }
}

/** Rhizome's API, over `createRequester` with the same options. */
export function createClient (options) {
  const { get, post, put, del, upload } = createRequester(options)

  // Jot's own server answers these beside the node. Where another server
  // serves the app, they get its page instead of an answer.
  const jotUpdate = (data) => {
    if (typeof data?.version !== 'string') throw new RhizomeError('notFound', { status: 404, data: null })
    return data
  }

  return {
    account: () => get('/api/account'),
    login: (login_name, password) => post('/api/account/login', { login_name, password }),
    logout: () => post('/api/account/logout', {}),
    setPrivateProcessing: (allow_external) => put('/api/account/private-processing', { allow_external }),
    range: (query = {}) => get('/api/fourthought/range', { roots: 1, ...query }),
    speakerGroups: () => get('/api/account/speaker-groups'),
    saveSpeakerGroup: (group) => post('/api/account/speaker-groups', { group }),
    speakerGroupChoices: () => get('/api/account/speaker-groups/choices'),
    changePassword: (current_password, new_password) =>
      post('/api/account/change-password', { current_password, new_password }),

    list: (query = {}) => get('/api/fourthought/list', { ...query, include_reply_counts: 1, include_origin: 1 }),
    // What this node offers beyond the base API (`{ features: [...] }`); 404 on older nodes.
    capabilities: () => get('/api/fourthought/capabilities'),
    // Thoughts nearest in meaning to `q`, votes left out (feature `semantic_search`); 503 when the node's model is down.
    search: (q, query = {}) => get('/api/fourthought/search', { ...query, q }),
    // `include_votes` attaches each node's vote summary as `votes` (feature `thread_votes`).
    thread: (id, peer_id, { include_votes } = {}) =>
      get('/api/fourthought/thread', { id, peer_id, include_origin: 1, ...(include_votes ? { include_votes: 1 } : {}) }),
    reference: (id, peer_id) => get('/api/fourthought/reference', { id, peer_id }),
    // Up to 50 at once (feature `references_batch`): `{ entries: { id: entry }, unavailable: { id: reason } }`.
    references: (ids, peer_id) => get('/api/fourthought/references', { ids: ids.join(','), peer_id }),
    // `include_voters` adds each speaker's latest vote as `voters` (feature `vote_voters`).
    votes: (id, peer_id, { include_voters } = {}) =>
      get('/api/fourthought/votes', { id, peer_id, ...(include_voters ? { include_voters: 1 } : {}) }),
    // The node's CSV of what `query` matches (`/list`'s filters); `scope: 'all'`
    // takes every thought I can see (feature `export_scope`). Resolves the text.
    exportCsv: async (query = {}) => {
      const data = await get('/api/fourthought/export.csv', query)
      return typeof data?.raw === 'string' ? data.raw : ''
    },
    speakers: () => get('/api/fourthought/speakers'),
    peers: () => get('/api/rhizome/v1/peers'),
    // Administrators only.
    nodeSettings: () => get('/api/rhizome/v1/settings'),
    saveNodeSettings: (changes) => post('/api/rhizome/v1/settings', changes),
    // The agent's goal and protocol, administrators only: `{ goal, protocol, version }`.
    // A save takes `goal` and/or `protocol` and answers the same; only a protocol change makes a new version.
    protocol: () => get('/api/protocol'),
    saveProtocol: (changes) => post('/api/protocol', changes),
    // What the node's model use has cost, administrators only. Amounts are
    // dollars as numbers; `daily_totals` lists newest first, only days with
    // calls; `budget` is the daily budget (0 for none).
    costs: () => get('/api/cost'),
    // How Iris runs for everyone on the node, administrators only:
    // `{ revision, mode, profiles, selected_profile, providers, browser_signin_available }`.
    // `mode` is 'api', 'subscription', 'local', or 'legacy' before the first save.
    inferenceSettings: () => get('/api/inference/settings'),
    // A mode's models, `{ models: [{ id, name, tools }] }`; a subscription's need its provider and connection.
    inferenceModels: (mode, { provider, connection } = {}) => get('/api/inference/models', { mode, provider, connection }),
    // Saves `{ mode, model, helper_model, provider?, connection? }` at `revision`; 409 when it is stale. Answers the settings.
    saveInferenceSettings: (settings) => put('/api/inference/settings', settings),
    // Starts a subscription sign-in: `{ connection, url, instruction, user_code? }` (a user code for method 'device').
    connectSubscription: (provider, method, connection) => post('/api/inference/connect', { provider, method, ...(connection ? { connection } : {}) }),
    disconnectSubscription: (provider, connection) => post('/api/inference/disconnect', { provider, connection }),
    // Asks the node at `address` to connect: 202 `{ request, status: 'pending', fingerprint }`, or 400 `{ error }` when it cannot be reached.
    connectPeer: (address) => post('/api/rhizome/v1/peers', { address }),
    pairRequests: () => get('/api/rhizome/v1/pair/requests'),
    exchanges: () => get('/api/fourthought/exchanges'),
    // This node's speakers a held claim may be recognized as: `{ accounts, speakers }`,
    // each `[{ speaker_id, name }]`; `speakers` adds representations without a login.
    recognitionCandidates: () => get('/api/admin/source-recognition'),
    // Keeps (or declines) a speaker from another node, by its request's `key`: `{ key, tracked }`.
    decideSource: (key, approve) => post('/api/admin/source-recognition', { key, approve }),
    // Decides a held exchange; `sources` maps a source's key to a local speaker_id,
    // and a source left out becomes a new source. Answers the exchange.
    decideExchange: (id, approve, sources = {}) =>
      post(`/api/admin/source-recognition/${encodeURIComponent(id)}`, { approve, sources }),
    // Tries again to copy a thought's references: `{ status }`.
    retryRetention: (id) => post(`/api/fourthought/reference-retention/${encodeURIComponent(id)}/retry`, {}),
    updateStatus: () => get('/api/admin/update/status'),
    // Asks the origin for new releases, then answers the status.
    checkUpdate: () => post('/api/admin/update/check', {}),
    // Hands the update to the launcher; 202 `{ status: 'restarting', target }`, 409 `{ error, status }` when it cannot start.
    applyUpdate: (target, confirmReleaseSwitch) => post('/api/admin/update/apply', { target, confirm_release_switch: confirmReleaseSwitch }),
    // Chooses which of the node's addresses `addresses[0]` is: 'same_computer', 'local_network' or 'internet'.
    prepareShare: (scope) => post('/api/rhizome/v1/settings', { prepare_share: true, address_scope: scope }),
    decidePairRequest: (node_id, approve) =>
      post(`/api/rhizome/v1/pair/requests/${encodeURIComponent(node_id)}/${approve ? 'approve' : 'reject'}`, {}),
    disconnectPeer: (node_id) => del(`/api/rhizome/v1/peers/${encodeURIComponent(node_id)}`),
    peerContext: (node_id) => get(`/api/rhizome/v1/peers/${encodeURIComponent(node_id)}/context`),
    peerSearch: (node_id, query) => get(`/api/rhizome/v1/peers/${encodeURIComponent(node_id)}/search`, query),
    // The accounts on this node: `{ accounts: [{ account, speaker, authority, access }] }`.
    adminSpeakers: () => get('/api/admin/speakers'),
    // `speaker_name` is both the login name and the display name; 201 with the new account.
    createSpeaker: ({ speaker_name, password, access }) => post('/api/admin/speakers', { speaker_name, password, access }),
    // `status` 'active' or 'suspended'; `access` names only the grants that change.
    // The copy of Jot served with this node: `{ version, latest, update_available, releases, blockers, can_apply, step, checked_at, check_error, last_result }`.
    jotUpdateStatus: () => get('/jot/update/status').then(jotUpdate),
    checkJotUpdate: () => post('/jot/update/check', {}).then(jotUpdate),
    // 202 once it has started, 409 `{ error, status }` when it cannot.
    applyJotUpdate: (target) => post('/jot/update/apply', { target }),
    updateSpeaker: (accountId, changes) => put(`/api/admin/speakers/${encodeURIComponent(accountId)}`, changes),
    // Ends the account's sessions; the node answers `{ ok }`, never the password.
    resetSpeakerPassword: (accountId, new_password) =>
      post(`/api/admin/speakers/${encodeURIComponent(accountId)}/reset-password`, { new_password }),
    // `{ ok, released_stakes }`; the speaker's thoughts stay.
    removeSpeaker: (accountId) => del(`/api/admin/speakers/${encodeURIComponent(accountId)}`),

    stake: (payload) => post('/api/fourthought/stake', payload),
    vote: ({ id, verity, valence, peer_id }) => post('/api/fourthought/vote', {
      id,
      verity: clamp(verity, 0, 1),
      valence: clamp(valence, -1, 1),
      ...(peer_id ? { peer_id } : {})
    }),
    suggest: ({ thought, tier, provided_type }) => post('/api/fourthought/suggest', {
      thought,
      tier,
      ...(provided_type ? { provided_type } : {})
    }),

    // Chat: one server-kept conversation per speaker, saved by revision. A
    // turn is a run; its answer comes from `/ws/chat/<run_id>` or `chatStatus`.
    chatHistory: () => get('/api/chat/history'),
    saveChatHistory: ({ speaker_id, revision, messages, completed_run_id }) => put('/api/chat/history', {
      speaker_id,
      revision,
      messages,
      ...(completed_run_id ? { completed_run_id } : {})
    }),
    // `confirm_stakes` makes Iris propose stakes for the speaker to confirm
    // instead of saving them (feature `stake_confirmation`); older nodes ignore it.
    // `recording_id` names the document (a recording's transcript) to review for stakes to propose.
    // `enable_thinking` (a boolean, feature `thinking`) asks the model to think first.
    chatRun: ({ prompt, history, max_steps = 4, preparation_token, confirm_stakes = true, enable_thinking, recording_id }) => post('/api/chat/run', {
      prompt,
      max_steps,
      ...(preparation_token ? { preparation_token } : {}),
      ...(recording_id ? { recording_id } : {}),
      agent_kwargs: {
        history,
        ...(confirm_stakes ? { confirm_stakes: true } : {}),
        ...(typeof enable_thinking === 'boolean' ? { enable_thinking } : {})
      }
    }),
    // Documents Iris can read in chat (Rhizome 0.1.8): `{ documents: [{ id, name, bytes, warnings, … }] }`.
    chatDocuments: () => get('/api/chat/documents'),
    addChatDocument: (file) => upload('/api/chat/documents', file),
    removeChatDocument: (id) => del(`/api/chat/documents/${encodeURIComponent(id)}`),
    clearChatDocuments: () => del('/api/chat/documents'),
    // Stakes Iris proposed in chat that await the speaker: `{ proposals }`.
    chatProposals: () => get('/api/chat/proposals'),
    // Stakes a proposal (with optional `edits`) or discards it.
    stakeProposal: (id, edits) => post(`/api/chat/proposals/${encodeURIComponent(id)}`, { action: 'stake', ...(edits ? { edits } : {}) }),
    discardProposal: (id) => post(`/api/chat/proposals/${encodeURIComponent(id)}`, { action: 'discard' }),
    noteProposalEdits: (id, edits) => post(`/api/chat/proposals/${encodeURIComponent(id)}`, { action: 'edit', edits }),
    // Makes run `show`'s set-aside proposals wait again and sets aside those of runs `aside` (feature `proposal_set_aside`).
    showProposalRun: (show, aside) => post('/api/chat/proposal-runs', { show: show ?? null, aside }),
    // Rhizome 0.1.8's review queue: `{ conversation_id, review, entries }`, each entry `{ id, status, payload }`.
    // Only a waiting entry's text and scores can change; a write names what it was made from, and is refused (400) if that changed.
    stakeQueue: () => get('/api/chat/stakes'),
    clearStakeQueue: () => post('/api/chat/stakes/clear', {}),
    setStakeReview: (review) => put('/api/chat/stakes/review', { review }),
    editQueuedStake: (id, { conversation_id, thought, verity, valence, original }) => put(`/api/chat/stakes/${encodeURIComponent(id)}/text`, {
      conversation_id,
      thought,
      verity,
      valence,
      original: original.thought,
      original_scores: [original.verity, original.valence]
    }),
    approveQueuedStake: (id, { conversation_id, thought, verity, valence }) => post(`/api/chat/stakes/${encodeURIComponent(id)}/approve`, {
      conversation_id,
      expected_thought: thought,
      expected_scores: [verity, valence]
    }),
    // Prepares the thread of `id` for the conversation at `revision`; resolves
    // `{ prompt, private, preparation_token }`. The prompt must be saved as the
    // next user message before the run that carries the token.
    chatThreadContext: ({ id, peer_id, revision }) => {
      const query = new URLSearchParams({ id: String(id) })
      if (peer_id) query.set('peer_id', peer_id)
      return post(`/api/chat/thread-context?${query}`, { revision, agent_kwargs: {} })
    },

    // Notifications: feedback requests to and from this speaker, and replies
    // and votes on their thoughts. `status` is read, dismissed or cleared.
    notifications: () => get('/api/feedback'),
    notification: (id) => get(`/api/feedback/${encodeURIComponent(id)}`),
    setNotificationStatus: (id, status) => post(`/api/feedback/${encodeURIComponent(id)}`, { status }),
    accessibleSpeakers: () => get('/api/fourthought/accessible-speakers'),
    // Which events notify the signed-in speaker, and the node's Web Push key.
    notificationSettings: () => get('/api/account/notifications'),
    setNotificationSettings: (patch) => put('/api/account/notifications', patch),
    // This browser's push subscription (`PushSubscription.toJSON()`), kept per speaker.
    addPushSubscription: (subscription) => post('/api/account/push-subscriptions', { subscription }),
    removePushSubscription: (endpoint) => del('/api/account/push-subscriptions', { endpoint }),
    // The node's signed manifest; `node_id` names this node to its peers.
    manifest: () => get('/.well-known/rhizome'),
    // Asks `recipients` (`[{ node_id, source_id }]`) to vote on or reply to
    // `target` (`{ node_id, thought }`). `request_id` makes a retry idempotent.
    requestFeedback: ({ request_id, target, recipients, action = 'either', note = '' }) =>
      post('/api/feedback', { request_id, target, recipients, action, note }),
    chatStatus: (run_id) => get(`/api/chat/status/${encodeURIComponent(run_id)}`),
    // The speaker's active runs; a node that can cancel them lists `run_cancel` in `features`.
    chatRuns: () => get('/api/chat/runs'),
    // Stops a run on the node (feature `run_cancel` of `chatRuns`).
    cancelChat: (run_id) => post(`/api/chat/cancel/${encodeURIComponent(run_id)}`, {}),

    distill: async ({ text, tier }) => {
      if (text.length > MAX_DISTILL) {
        throw new RhizomeError('validation', { message: 'text must be 50000 characters or fewer' })
      }
      return post('/api/fourthought/distill', { text, tier })
    }
  }
}

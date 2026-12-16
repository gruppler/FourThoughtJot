import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { normalizeNodeUrl } from 'src/services/rhizome/node-url.js'
import { resetRhizome, useRhizome } from 'src/services/rhizome/index.js'
import { announceSessionChange } from 'src/services/session-sync.js'

const isBex = () => process.env.MODE === 'bex'
const speakerOf = (payload) => payload?.speaker?.speaker_id ?? null

/**
 * The signed-in session. Rhizome keeps the session itself in an httponly
 * cookie; this store holds what the API returns alongside it. Only `account`
 * (`{ account, speaker }`, display data) is persisted, under `KEYS.account`.
 * `access` and `csrfToken` live in memory only.
 *
 * `status` is `unknown` until `init()` settles, then `anonymous` or
 * `authenticated`. `lastError` (`{ kind, message }`) is set when `init()` or
 * `revalidate()` could not reach the node or read storage (storage failures
 * as kind `server`), and when a `logout()` request failed, so the UI can tell
 * offline or missing host access apart from being logged out. An
 * `authenticated` session the node could not confirm stays `authenticated`
 * with `lastError` set. A successful `init()`,
 * `login()`, refresh or `logout()` clears it, as does `setNode()`.
 *
 * `login()`, `logout()` and `expire()` announce the change to the other tabs
 * of the PWA (`announceSessionChange`), `logout()` with reason `'logout'` and
 * the speaker who left;
 * `revalidate()` is how a context learns a change made elsewhere, and
 * `forgetLocal()` how it learns a logout.
 */
export const useSessionStore = defineStore('session', () => {
  const nodeUrl = ref(isBex() ? null : window.location.origin)
  const account = ref(null)
  const access = ref(null)
  // 'admin' or 'speaker'; in memory only, like `access`.
  const authority = ref(null)
  /** `{ eligible, allow_external }`: whether outside models may process private thoughts. */
  const privateProcessing = ref(null)
  const csrfToken = ref(null)
  const status = ref('unknown')
  const lastError = ref(null)

  // The node's administrators: its settings, connections and their notifications.
  const isAdmin = computed(() => authority.value === 'admin')
  const canStake = computed(() => access.value?.stake === true)
  // As in Rhizome: the node's agent, and some model to run it on.
  const canChat = computed(() => {
    const a = access.value ?? {}
    return a.use_agents === true && Boolean(a.use_local_models || a.use_paid_models || a.use_subscription_models)
  })
  const displayName = computed(() => account.value?.speaker?.display_name ?? '')
  const speakerId = computed(() => speakerOf(account.value))

  let initializing = null
  let refreshing = null
  let revalidating = null
  let again = false
  // Counts `load()` runs; only the latest one's answer is applied.
  let loads = 0

  // Session generation. Ending a session (`clear`, `expire`, `setNode`) or
  // starting one (`login`, a refresh that finds another speaker) bumps it; an `account()` answer that arrives after
  // a bump describes a superseded session and is dropped. A bump also detaches
  // any refresh in flight, so the new session's callers start their own.
  let epoch = 0
  function bump () {
    epoch++
    refreshing = null
  }

  /**
   * Writes `account.value` to `KEYS.account`, or removes the key when it is
   * null. Best-effort: a storage failure never fails a session change. When
   * the session changed while the write was out, that write may have landed
   * after the newer session's, so the newer state is written again.
   */
  async function persistAccount () {
    const started = epoch
    // Storage can't clone reactive proxies.
    const value = toRaw(account.value)
    const kv = getKV()
    await (value ? kv.set(KEYS.account, value) : kv.remove(KEYS.account)).catch(() => {})
    if (epoch !== started) await persistAccount()
  }

  // Callers check `epoch` right before calling: the state is assigned
  // synchronously, so only the awaited write can outlive the session.
  async function apply (payload) {
    account.value = { account: payload.account, speaker: payload.speaker }
    access.value = payload.access
    authority.value = payload.authority ?? null
    privateProcessing.value = payload.private_processing ?? null
    csrfToken.value = payload.csrf_token
    status.value = 'authenticated'
    lastError.value = null
    await persistAccount()
  }

  /** Saves whether outside models may process private thoughts; rejects with the node's refusal. */
  async function setPrivateProcessing (allowExternal) {
    const started = epoch
    const data = await useRhizome().setPrivateProcessing(allowExternal)
    if (started === epoch) privateProcessing.value = data.private_processing ?? null
  }

  async function clear () {
    bump()
    account.value = null
    access.value = null
    authority.value = null
    privateProcessing.value = null
    csrfToken.value = null
    status.value = 'anonymous'
    await persistAccount()
  }

  /**
   * Reads the saved node and display account, then asks the node. Never
   * rejects: a storage failure or an unreachable node sets `lastError`
   * (storage failures as kind `server`) and is not kept as the `init()`
   * result; it ends in `anonymous`, except that an `authenticated` session
   * keeps its state.
   * In bex mode without a saved node it asks nothing. A run superseded by a
   * later one applies nothing and settles with it. An answer for another
   * speaker starts a new session generation.
   */
  async function load () {
    const started = epoch
    const run = ++loads
    let saved = nodeUrl.value
    let display = null
    let payload = null
    let failure = null
    try {
      const kv = getKV()
      if (isBex()) saved = (await kv.get(KEYS.nodeUrl)) ?? null
      display = (await kv.get(KEYS.account)) ?? null
      if (saved) payload = await useRhizome().account()
    } catch (err) {
      failure = err
    }
    if (epoch !== started) return
    if (run !== loads) return initializing
    if (failure && failure.kind !== 'auth' && status.value === 'authenticated') {
      initializing = null
      lastError.value = { kind: failure.kind ?? 'server', message: failure.message }
      return
    }
    nodeUrl.value = saved
    lastError.value = null
    if (failure && failure.kind !== 'auth') {
      initializing = null
      account.value = display
      status.value = 'anonymous'
      lastError.value = { kind: failure.kind ?? 'server', message: failure.message }
    } else if (payload?.authenticated) {
      if (speakerOf(payload) !== speakerOf(account.value)) bump()
      await apply(payload)
    } else {
      await clear()
    }
  }

  /**
   * Learns the session from the node once. Concurrent and later calls share
   * the first call's promise; a call that could not reach the node or read
   * storage is not kept, so the next call tries again.
   */
  function init () {
    if (!initializing) initializing = load()
    return initializing
  }

  /**
   * Asks the node again, whatever `init()` learned before. Never rejects.
   * Single-flight: calls made while one is out return its promise and make
   * it ask exactly once more when it settles, so the last call's question
   * is always answered after it was asked.
   */
  function revalidate () {
    if (revalidating) {
      again = true
      return revalidating
    }
    revalidating = (async () => {
      try {
        do {
          again = false
          initializing = null
          await init()
        } while (again)
      } finally {
        revalidating = null
      }
    })()
    return revalidating
  }

  /** The current session generation; a write records it with its CSRF token. */
  function generation () {
    return epoch
  }

  /**
   * Fetches a fresh CSRF token for the write started in generation `since`
   * (the current one by default). Returns null without a request when the
   * session has changed since. Concurrent callers share one request. Returns
   * null, after `expire()`, when the node no longer knows the session. When
   * the session changed while the request was out, the answer is dropped and
   * null is returned. When the node answers for another speaker, that session
   * is applied as a new one and null is returned.
   */
  function refreshCsrf (since = epoch) {
    if (since !== epoch) return Promise.resolve(null)
    if (!refreshing) {
      const started = epoch
      const run = (async () => {
        try {
          const payload = await useRhizome().account()
          // A superseded session's write must not be retried under another session's token.
          if (epoch !== started) return null
          if (!payload?.authenticated) {
            expire()
            return null
          }
          // Another account signed in on this cookie: never retry the write under it.
          if (speakerOf(payload) !== speakerOf(account.value)) {
            bump()
            await apply(payload)
            return null
          }
          await apply(payload)
          return epoch === started ? payload.csrf_token : null
        } catch (err) {
          if (epoch !== started) return null
          if (err.kind !== 'auth') throw err
          expire()
          return null
        } finally {
          if (refreshing === run) refreshing = null
        }
      })()
      refreshing = run
    }
    return refreshing
  }

  /** Logs in and resolves the login payload; a failure rethrows its `RhizomeError`. */
  async function login (name, password) {
    const payload = await useRhizome().login(name, password)
    bump()
    await apply(payload)
    announceSessionChange()
    return payload
  }

  /**
   * Logs out on the node if it can be reached; the local session ends either
   * way, and the saved feed page and draft are removed (best-effort). A failed request
   * is reported in `lastError`, not thrown.
   */
  async function logout () {
    const speakerId = speakerOf(account.value)
    let failure = null
    try {
      await useRhizome().logout()
    } catch (err) {
      failure = { kind: err.kind, message: err.message }
    }
    await clear()
    lastError.value = failure
    announceSessionChange('logout', speakerId)
    // The saved feed page and draft belong to the account that just left; an expiry keeps them.
    await getKV().remove(KEYS.feedLastPage).catch(() => {})
    await getKV().remove(KEYS.draft).catch(() => {})
  }

  /**
   * Drops the credentials of a session the node rejected. Persisted data is
   * untouched. Unless the session is `authenticated` there is nothing to end,
   * so it does nothing.
   */
  function expire () {
    if (status.value !== 'authenticated') return
    bump()
    csrfToken.value = null
    access.value = null
    authority.value = null
    privateProcessing.value = null
    status.value = 'anonymous'
    announceSessionChange()
  }

  /**
   * Ends the session in this context after another context logged out: no
   * request, no announcement, and storage is left to the context that logged
   * out. It holds whether or not the node can be reached.
   */
  function forgetLocal () {
    bump()
    account.value = null
    access.value = null
    authority.value = null
    privateProcessing.value = null
    csrfToken.value = null
    status.value = 'anonymous'
    lastError.value = null
  }

  /**
   * Extension only: saves the home node through the background and starts a
   * fresh, anonymous session for it. Resolves `{ granted }`, whether host
   * access is already granted; it never asks for it.
   */
  async function setNode (url) {
    const api = globalThis.browser ?? globalThis.chrome
    const reply = await api.runtime.sendMessage({ type: 'node.set', nodeUrl: url })
    if (!reply.ok) throw new RhizomeError(reply.error.kind, { message: reply.error.message })
    nodeUrl.value = normalizeNodeUrl(url)
    lastError.value = null
    await clear()
    resetRhizome()
    initializing = null
    return { granted: reply.granted }
  }

  /**
   * Extension only: asks the background for the saved home node and whether
   * host access to it is granted, and resolves `{ nodeUrl, granted }`.
   * Only `nodeUrl` is synced from the answer; the session is untouched.
   */
  async function nodeStatus () {
    const api = globalThis.browser ?? globalThis.chrome
    const reply = await api.runtime.sendMessage({ type: 'node.status' })
    nodeUrl.value = reply.nodeUrl
    return reply
  }

  return {
    nodeUrl,
    account,
    access,
    privateProcessing,
    setPrivateProcessing,
    csrfToken,
    status,
    lastError,
    canStake,
    canChat,
    isAdmin,
    displayName,
    speakerId,
    init,
    revalidate,
    generation,
    refreshCsrf,
    login,
    logout,
    expire,
    forgetLocal,
    setNode,
    nodeStatus
  }
})

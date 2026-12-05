import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { normalizeNodeUrl } from 'src/services/rhizome/node-url.js'
import { resetRhizome, useRhizome } from 'src/services/rhizome/index.js'

const isBex = () => process.env.MODE === 'bex'

/**
 * The signed-in session. Rhizome keeps the session itself in an httponly
 * cookie; this store holds what the API returns alongside it. Only `account`
 * (`{ account, speaker }`, display data) is persisted, under `KEYS.account`.
 * `access` and `csrfToken` live in memory only.
 *
 * `status` is `unknown` until `init()` settles, then `anonymous` or
 * `authenticated`. `lastError` (`{ kind, message }`) is set when `init()`
 * could not reach the node, so the UI can tell offline or missing host access
 * apart from being logged out.
 */
export const useSessionStore = defineStore('session', () => {
  const nodeUrl = ref(isBex() ? null : window.location.origin)
  const account = ref(null)
  const access = ref(null)
  const csrfToken = ref(null)
  const status = ref('unknown')
  const lastError = ref(null)

  const canStake = computed(() => access.value?.stake === true)
  const displayName = computed(() => account.value?.speaker?.display_name ?? '')

  let initializing = null
  let refreshing = null

  async function apply (payload) {
    account.value = { account: payload.account, speaker: payload.speaker }
    access.value = payload.access
    csrfToken.value = payload.csrf_token
    status.value = 'authenticated'
    lastError.value = null
    await getKV().set(KEYS.account, { account: payload.account, speaker: payload.speaker })
  }

  async function clear () {
    account.value = null
    access.value = null
    csrfToken.value = null
    status.value = 'anonymous'
    await getKV().remove(KEYS.account)
  }

  async function load () {
    const kv = getKV()
    if (isBex()) {
      nodeUrl.value = (await kv.get(KEYS.nodeUrl)) ?? null
      if (!nodeUrl.value) {
        status.value = 'anonymous'
        return
      }
    }
    account.value = (await kv.get(KEYS.account)) ?? null
    try {
      const payload = await useRhizome().account()
      if (payload?.authenticated) await apply(payload)
      else await clear()
    } catch (err) {
      if (err.kind === 'auth') {
        await clear()
      } else {
        status.value = 'anonymous'
        lastError.value = { kind: err.kind, message: err.message }
        initializing = null
      }
    }
  }

  /**
   * Learns the session from the node once. Concurrent and later calls share
   * the first call's promise; a call that could not reach the node is not
   * kept, so the next call asks again.
   */
  function init () {
    if (!initializing) initializing = load()
    return initializing
  }

  /**
   * Fetches a fresh CSRF token. Concurrent callers share one request. Returns
   * null, after `expire()`, when the node no longer knows the session.
   */
  function refreshCsrf () {
    if (!refreshing) {
      refreshing = (async () => {
        try {
          const payload = await useRhizome().account()
          if (!payload?.authenticated) {
            expire()
            return null
          }
          await apply(payload)
          return csrfToken.value
        } finally {
          refreshing = null
        }
      })()
    }
    return refreshing
  }

  /** Logs in and resolves the login payload; a failure rethrows its `RhizomeError`. */
  async function login (name, password) {
    const payload = await useRhizome().login(name, password)
    await apply(payload)
    return payload
  }

  /** Logs out on the node if it can be reached; the local session ends either way. */
  async function logout () {
    try {
      await useRhizome().logout()
    } catch {}
    await clear()
  }

  /** Drops the credentials of a session the node rejected. Persisted data is untouched. */
  function expire () {
    csrfToken.value = null
    access.value = null
    status.value = 'anonymous'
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

  return {
    nodeUrl,
    account,
    access,
    csrfToken,
    status,
    lastError,
    canStake,
    displayName,
    init,
    refreshCsrf,
    login,
    logout,
    expire,
    setNode
  }
})

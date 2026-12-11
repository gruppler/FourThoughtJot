import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { KINDS } from 'src/services/rhizome/errors.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { isThoughtId, nonEmpty } from 'src/services/rhizome/stake.js'
import { registerOutboxSync } from 'src/services/background-sync.js'
import { useSessionStore } from 'src/stores/session.js'
import { ITEMS_LOCK, withOutboxLock } from 'src/stores/outbox-lock.js'

const ITEM_KINDS = ['stake', 'vote']
const STATES = ['queued', 'failed']
// Rejections a resend cannot fix: the user edits or discards the item.
const FAILED_KINDS = new Set(['validation', 'forbidden', 'notFound', 'csrf'])
// Rhizome stamps stakes with server time; `queuedAt` comes from the client clock.
const CLOCK_MARGIN_MS = 5 * 60 * 1000

/** Whether a failed write belongs in the outbox: only network failures do. */
export const isQueueable = (err) => err?.kind === 'network'

const plain = (value) => JSON.parse(JSON.stringify(value))
const isObject = (value) => value !== null && typeof value === 'object'
const isInstant = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value))

const validPayload = {
  stake: (p) => typeof p.thought === 'string',
  vote: (p) => isThoughtId(p.id) && Number.isFinite(p.verity) && Number.isFinite(p.valence)
}

function isItem (item) {
  return isObject(item) &&
    nonEmpty(item.clientId) &&
    ITEM_KINDS.includes(item.kind) &&
    isObject(item.payload) && validPayload[item.kind](item.payload) &&
    isInstant(item.queuedAt) &&
    (item.sentAt === undefined || isInstant(item.sentAt)) &&
    Number.isInteger(item.attempts) && item.attempts >= 0 &&
    (item.lastError === null || (isObject(item.lastError) && typeof item.lastError.message === 'string')) &&
    STATES.includes(item.state) &&
    nonEmpty(item.speakerId) &&
    nonEmpty(item.nodeUrl)
}

const byAge = (a, b) => Date.parse(a.queuedAt) - Date.parse(b.queuedAt)

/**
 * The entry `speakerId` staked with exactly `payload.thought` since shortly
 * before `queuedAt`, or null. Rhizome has no idempotency key, so this is how a
 * resent stake learns that an earlier attempt landed.
 */
export async function findExistingStake (client, payload, queuedAt, speakerId) {
  const after = new Date(Date.parse(queuedAt) - CLOCK_MARGIN_MS).toISOString()
  const { entries } = await client.list({ q: payload.thought, speaker_id: speakerId, after, limit: 20 })
  return entries.find((entry) => entry.thought === payload.thought) ?? null
}

/**
 * Stakes and votes that failed with a network error, persisted under
 * `KEYS.outbox` and sent later, each at most once.
 *
 * Storage is the source of truth, shared by every page, popup and worker of
 * the install: each change re-reads it and writes it back under a Web Lock,
 * and a flush holds a second lock for its whole run, so one context sends at
 * a time and always from the stored list. `items` mirrors the last list read.
 *
 * An item is bound to the speaker and node it was queued under; `flush()`
 * sends only the items of the current authenticated session and leaves the
 * rest queued; an item that stops belonging to the session while `sentAt` is
 * written stays queued, unsent. Items go oldest first. `sentAt` is written before each send;
 * the write is best-effort, so after a storage failure the marker may be
 * missing. A stake whose earlier send may have landed (`attempts > 0` or
 * `sentAt` set) is first looked up with `findExistingStake` and dropped if
 * found. Votes are resent as they are: Rhizome counts each speaker's latest
 * vote.
 *
 * Outcomes of a send: success removes the item; `auth`, or `csrf` once the
 * item no longer belongs to the current session (it ended, or another
 * account signed in), stops with the item queued; `validation`, `forbidden`,
 * `notFound` and a final `csrf` mark it `failed`; `network` counts an attempt
 * and stops; any other error counts an attempt and moves on, leaving the item
 * queued.
 */
export const useOutboxStore = defineStore('outbox', () => {
  // This app's session, not whichever Pinia is active when an action resumes.
  const session = useSessionStore()
  const items = ref([])

  const count = computed(() => items.value.filter((item) => item.state === 'queued').length)
  const failedCount = computed(() => items.value.filter((item) => item.state === 'failed').length)

  let loading = null
  let flushing = null

  /**
   * Reads the stored list under the items lock, applies `change` to it and
   * writes it back (best-effort), then mirrors it in `items`. When storage
   * cannot be read, `change` applies to `items` only: a copy that may be
   * stale must never overwrite what other contexts stored. With `mustStore`
   * it rejects instead and leaves `items` unchanged. Resolves
   * `{ fresh, result }`: whether storage was read, and what `change` returned.
   */
  function locked (change, { mustStore = false } = {}) {
    return withOutboxLock(async () => {
      let list = null
      try {
        const saved = await getKV().get(KEYS.outbox)
        list = Array.isArray(saved) ? saved.filter(isItem) : []
      } catch {}
      const fresh = list !== null
      if (!fresh && mustStore) throw new Error('The outbox could not be saved')
      if (!fresh) list = plain(items.value)
      const result = change?.(list)
      if (change && fresh) await getKV().set(KEYS.outbox, plain(list)).catch(() => {})
      items.value = list
      return { fresh, result }
    }, ITEMS_LOCK)
  }

  const indexOf = (list, clientId) => list.findIndex((item) => item.clientId === clientId)

  /** Applies `patch` to the stored item and resolves it, or null when it is gone. */
  async function update (clientId, patch) {
    const { result } = await locked((list) => {
      const item = list[indexOf(list, clientId)]
      return item ? Object.assign(item, patch) : null
    })
    return result
  }

  /** Reads the stored items once, dropping malformed ones. A failed read is not kept; never rejects. */
  function load () {
    if (!loading) {
      loading = locked().then(({ fresh }) => {
        if (!fresh) loading = null
      })
    }
    return loading
  }

  /** Whether `item` was queued by the speaker and node of the current authenticated session. */
  function isCurrent (item) {
    return session.status === 'authenticated' &&
      item.speakerId === session.account?.speaker?.speaker_id &&
      item.nodeUrl === session.nodeUrl
  }

  /**
   * Queues a plain copy of `payload` (the request body) under the current
   * speaker and node, and resolves the new item. A stake's IRIS receipt is
   * dropped: receipts expire and are never stored. `attempts` above 0 marks a
   * stake that may already have landed. Throws without an authenticated
   * speaker, and when storage cannot be read: an item kept only in memory
   * would be lost on the next read or reload.
   */
  async function enqueue (kind, payload, { attempts = 0 } = {}) {
    if (!ITEM_KINDS.includes(kind)) throw new Error(`unknown outbox kind: ${kind}`)
    const speakerId = session.account?.speaker?.speaker_id
    if (session.status !== 'authenticated' || !speakerId) {
      throw new Error('the outbox needs an authenticated speaker')
    }
    const { iris_assessment_receipt: _receipt, ...body } = plain(payload)
    const item = {
      clientId: crypto.randomUUID(),
      kind,
      payload: kind === 'stake' ? body : plain(payload),
      queuedAt: new Date().toISOString(),
      attempts,
      lastError: null,
      state: 'queued',
      speakerId,
      nodeUrl: session.nodeUrl
    }
    await locked((list) => list.push(plain(item)), { mustStore: true })
    registerOutboxSync()
    return item
  }

  /** Sends one item (a snapshot) and resolves whether the flush may go on. */
  async function send (item) {
    const client = useRhizome()
    try {
      if (item.kind === 'stake' && (item.attempts > 0 || item.sentAt)) {
        const existing = await findExistingStake(client, item.payload, item.queuedAt, item.speakerId)
          .catch((err) => {
            if (isQueueable(err)) throw err
            return null
          })
        if (existing) {
          await discard(item.clientId)
          return true
        }
      }
      if (!isCurrent(item)) return false
      if (!(await update(item.clientId, { sentAt: new Date().toISOString() }))) return true
      // The client reads the CSRF token when the request starts, so ownership is checked in the same tick.
      if (!isCurrent(item)) return false
      await (item.kind === 'stake' ? client.stake(item.payload) : client.vote(item.payload))
    } catch (err) {
      const kind = KINDS.includes(err.kind) ? err.kind : 'server'
      const ended = kind === 'auth' || (kind === 'csrf' && !isCurrent(item))
      const patch = { lastError: { kind, message: err.message } }
      if (!ended && FAILED_KINDS.has(kind)) patch.state = 'failed'
      else if (!ended) patch.attempts = item.attempts + 1
      await update(item.clientId, patch)
      if (kind === 'auth') session.expire()
      return !ended && kind !== 'network'
    }
    await discard(item.clientId)
    return true
  }

  // Each item is tried at most once per run. The list is re-read before each
  // pick, so changes from this or another context during the run are honoured.
  async function run () {
    const tried = new Set()
    for (;;) {
      await locked()
      const next = items.value
        .filter((item) => item.state === 'queued' && !tried.has(item.clientId) && isCurrent(item))
        .sort(byAge)[0]
      if (!next) return
      tried.add(next.clientId)
      if (!(await send(plain(next)))) return
    }
  }

  /**
   * Sends the current session's queued items. Single-flight: a call while a
   * flush runs in this context returns that flush's promise; flushes in other
   * contexts wait for each other. Never rejects.
   */
  function flush () {
    if (!flushing) flushing = withOutboxLock(run).finally(() => { flushing = null })
    return flushing
  }

  /**
   * Puts a failed item back in the queue, keeping its attempts, and flushes.
   * When a running flush had already passed the item, it flushes once more.
   */
  async function retry (clientId) {
    const { result: requeued } = await locked((list) => {
      const item = list[indexOf(list, clientId)]
      if (item?.state !== 'failed') return false
      item.state = 'queued'
      item.lastError = null
      return true
    })
    if (!requeued) return
    await flush()
    const item = items.value[indexOf(items.value, clientId)]
    if (item?.state === 'queued' && item.lastError === null && isCurrent(item)) await flush()
  }

  /**
   * Removes the current session's queued votes on `id` (matched by its string
   * form) from `peerId`, or from the home node when it is empty. A vote that
   * landed makes them stale: sent later, they would replace it. A vote with
   * `sentAt` may be in flight, and a flush removes it itself.
   */
  async function dropQueuedVotes (id, peerId = null) {
    await locked((list) => {
      const stale = (item) => item.kind === 'vote' && item.state === 'queued' && !item.sentAt && isCurrent(item) &&
        String(item.payload.id) === String(id) && (item.payload.peer_id || null) === (peerId || null)
      const kept = list.filter((item) => !stale(item))
      list.splice(0, list.length, ...kept)
    })
  }

  async function discard (clientId) {
    await locked((list) => {
      const index = indexOf(list, clientId)
      if (index >= 0) list.splice(index, 1)
    })
  }

  return { items, count, failedCount, load, isCurrent, enqueue, flush, retry, dropQueuedVotes, discard }
})

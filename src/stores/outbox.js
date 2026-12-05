import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { KINDS } from 'src/services/rhizome/errors.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { isThoughtId, nonEmpty } from 'src/services/rhizome/stake.js'
import { registerOutboxSync } from 'src/services/background-sync.js'
import { useSessionStore } from 'src/stores/session.js'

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

const validPayload = {
  stake: (p) => typeof p.thought === 'string',
  vote: (p) => isThoughtId(p.id) && Number.isFinite(p.verity) && Number.isFinite(p.valence)
}

function isItem (item) {
  return isObject(item) &&
    nonEmpty(item.clientId) &&
    ITEM_KINDS.includes(item.kind) &&
    isObject(item.payload) && validPayload[item.kind](item.payload) &&
    typeof item.queuedAt === 'string' && !Number.isNaN(Date.parse(item.queuedAt)) &&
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
 * An item is bound to the speaker and node it was queued under; `flush()`
 * sends only the items of the current authenticated session and leaves the
 * rest queued. Items go oldest first. A stake that already failed on the
 * network is first looked up with `findExistingStake` and dropped if found.
 * Votes are resent as they are: Rhizome counts each speaker's latest vote.
 *
 * Outcomes of a send: success removes the item; `auth` ends the session and
 * stops; `validation`, `forbidden`, `notFound` and a final `csrf` mark it
 * `failed`; `network` counts an attempt and stops; any other error counts an
 * attempt and moves on, leaving the item queued.
 */
export const useOutboxStore = defineStore('outbox', () => {
  const items = ref([])

  const count = computed(() => items.value.filter((item) => item.state === 'queued').length)
  const failedCount = computed(() => items.value.filter((item) => item.state === 'failed').length)

  let loading = null
  let flushing = null

  async function read () {
    let saved
    try {
      saved = await getKV().get(KEYS.outbox)
    } catch {
      return false
    }
    const stored = Array.isArray(saved) ? saved.filter(isItem) : []
    const known = new Set(stored.map((item) => item.clientId))
    items.value = [...stored, ...items.value.filter((item) => !known.has(item.clientId))]
    return true
  }

  /** Reads the stored items once, dropping malformed ones. A failed read is not kept; never rejects. */
  function load () {
    if (!loading) {
      loading = read().then((ok) => {
        if (!ok) loading = null
      })
    }
    return loading
  }

  /** Best-effort write of every item. */
  async function persist () {
    await getKV().set(KEYS.outbox, plain(items.value)).catch(() => {})
  }

  const find = (clientId) => items.value.find((item) => item.clientId === clientId)

  /** Whether `item` was queued by the speaker and node of the current authenticated session. */
  function isCurrent (item) {
    const session = useSessionStore()
    return session.status === 'authenticated' &&
      item.speakerId === session.account?.speaker?.speaker_id &&
      item.nodeUrl === session.nodeUrl
  }

  /**
   * Queues a plain copy of `payload` (the exact request body) under the
   * current speaker and node, and resolves the new item. Throws without an
   * authenticated speaker.
   */
  async function enqueue (kind, payload) {
    if (!ITEM_KINDS.includes(kind)) throw new Error(`unknown outbox kind: ${kind}`)
    const session = useSessionStore()
    const speakerId = session.account?.speaker?.speaker_id
    if (session.status !== 'authenticated' || !speakerId) {
      throw new Error('the outbox needs an authenticated speaker')
    }
    await load()
    const item = {
      clientId: crypto.randomUUID(),
      kind,
      payload: plain(payload),
      queuedAt: new Date().toISOString(),
      attempts: 0,
      lastError: null,
      state: 'queued',
      speakerId,
      nodeUrl: session.nodeUrl
    }
    items.value.push(item)
    await persist()
    registerOutboxSync()
    return item
  }

  async function attempt (item) {
    const client = useRhizome()
    if (item.kind === 'stake' && item.attempts > 0) {
      const existing = await findExistingStake(client, item.payload, item.queuedAt, item.speakerId)
        .catch((err) => {
          if (isQueueable(err)) throw err
          return null
        })
      if (existing) return
    }
    await (item.kind === 'stake' ? client.stake(item.payload) : client.vote(item.payload))
  }

  /** Sends one item and resolves whether the flush may go on. */
  async function send (item) {
    try {
      await attempt(item)
    } catch (err) {
      const kind = KINDS.includes(err.kind) ? err.kind : 'server'
      item.lastError = { kind, message: err.message }
      if (FAILED_KINDS.has(kind)) item.state = 'failed'
      else if (kind !== 'auth') item.attempts++
      await persist()
      if (kind === 'auth') useSessionStore().expire()
      return kind !== 'auth' && kind !== 'network'
    }
    await discard(item.clientId)
    return true
  }

  // Each item is tried at most once per run. Items are picked one at a time,
  // so a discard, a retry or a session change during the run is honoured.
  async function run () {
    await load()
    const tried = new Set()
    for (;;) {
      const next = items.value
        .filter((item) => item.state === 'queued' && !tried.has(item.clientId) && isCurrent(item))
        .sort(byAge)[0]
      if (!next) return
      tried.add(next.clientId)
      if (!(await send(next))) return
    }
  }

  /**
   * Sends the current session's queued items. Single-flight: a call while a
   * flush runs returns that flush's promise. Never rejects.
   */
  function flush () {
    if (!flushing) flushing = run().finally(() => { flushing = null })
    return flushing
  }

  /** Puts a failed item back in the queue, keeping its attempts, and flushes. */
  async function retry (clientId) {
    await load()
    const item = find(clientId)
    if (item?.state !== 'failed') return
    item.state = 'queued'
    item.lastError = null
    await persist()
    await flush()
  }

  async function discard (clientId) {
    await load()
    items.value = items.value.filter((item) => item.clientId !== clientId)
    await persist()
  }

  return { items, count, failedCount, load, isCurrent, enqueue, flush, retry, discard }
})

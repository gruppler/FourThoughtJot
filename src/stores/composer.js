import { defineStore } from 'pinia'
import { ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { isQueueable, useOutboxStore } from 'src/stores/outbox.js'
import { ALLOWED_TIERS, ALLOWED_TYPES, normalizeDomain } from 'src/constants/fourthought.js'
import { DRAFT_FIELDS, clamp, isThoughtId, nonEmpty, stakePayload } from 'src/services/rhizome/stake.js'

const PERSIST_MS = 500

/**
 * The thought being written, persisted (debounced) under `KEYS.draft`, plus
 * the rows of a multi-thought stake. The IRIS receipt stays in memory only.
 *
 * The stored draft carries its owner (`speakerId`, `nodeUrl`): it is written
 * only while the session that edited it is current, and read only for that
 * owner. `forgetAccount()` drops what memory holds for the previous account,
 * along with the answers of requests it started.
 *
 * Stake failures land in `fieldErrors`:
 * validation messages on `thought`, everything else on `form`. A stake that
 * fails on the network goes to the outbox instead.
 */
export const useComposerStore = defineStore('composer', () => {
  const settings = useSettingsStore()
  // This app's session, not whichever Pinia is active when an action resumes.
  const session = useSessionStore()

  const defaults = () => ({
    thought: '',
    type: 'statement',
    domain: settings.defaultDomain,
    verity: 0.5,
    valence: 0,
    tier: settings.defaultTier,
    reply_to: null,
    peer_id: null,
    references: [],
    iris_assessment_receipt: null
  })

  const draft = ref(defaults())
  const replyTarget = ref(null)
  const mode = ref('single')
  const multi = ref([])
  const suggesting = ref(false)
  const distilling = ref(false)
  const staking = ref(false)
  const fieldErrors = ref({})

  let loading = null
  // Reads of the stored draft still out; `clear()` guards against them.
  let reading = 0
  let timer = null
  let nextKey = 1
  // Bumped by `forgetAccount()` and `clear()`; a request started before the bump is dropped.
  let generation = 0
  // Fields set before the stored draft is applied; the stored values are older.
  const dirty = new Set()

  const owner = () => ({ speakerId: session.account?.speaker?.speaker_id ?? null, nodeUrl: session.nodeUrl })

  function ownedByCurrent (saved) {
    const { speakerId, nodeUrl } = owner()
    return Boolean(speakerId) && saved?.speakerId === speakerId && saved.nodeUrl === nodeUrl
  }

  function persist () {
    clearTimeout(timer)
    const edited = owner()
    timer = setTimeout(() => {
      timer = null
      if (!ownedByCurrent(edited)) return
      const { iris_assessment_receipt: _receipt, ...stored } = JSON.parse(JSON.stringify(draft.value))
      getKV().set(KEYS.draft, { ...edited, ...stored }).catch(() => {})
    }, PERSIST_MS)
  }

  // A read without a known speaker applies the defaults only and is not kept.
  async function read () {
    const started = generation
    await settings.load()
    let saved
    try {
      saved = await getKV().get(KEYS.draft)
    } catch {
      return false
    }
    // A read started before a generation bump applies nothing; a newer read owns the draft.
    if (started !== generation) return false
    const next = defaults()
    for (const key of dirty) next[key] = draft.value[key]
    if (ownedByCurrent(saved)) {
      for (const [key, valid] of Object.entries(DRAFT_FIELDS)) {
        if (!dirty.has(key) && valid(saved[key])) next[key] = saved[key]
      }
      next.references = next.references.filter((r) => r && isThoughtId(r.id))
    }
    draft.value = next
    if (!owner().speakerId) return false
    dirty.clear()
    if (next.reply_to !== null && !replyTarget.value) replyTarget.value = { id: next.reply_to, thought: '', speaker: '' }
    return true
  }

  /**
   * Reads the stored draft once, applying it only for its owner; a read that
   * failed or had no speaker to match is not kept. Never rejects.
   */
  function load () {
    if (!loading) {
      reading++
      const current = read().then((ok) => {
        reading--
        if (!ok && loading === current) loading = null
      })
      loading = current
    }
    return loading
  }

  /**
   * Applies `patch` to the draft and persists it after a quiet 500 ms. A new
   * thought drops the IRIS receipt, which is bound to the text it assessed.
   */
  function update (patch) {
    if ('thought' in patch && patch.thought !== draft.value.thought) {
      patch = { iris_assessment_receipt: null, ...patch }
      const { thought, ...rest } = fieldErrors.value
      fieldErrors.value = rest
    }
    Object.assign(draft.value, patch)
    for (const key of Object.keys(patch)) dirty.add(key)
    persist()
  }

  /** Drops a pending debounced save, so no draft is written after this call. */
  function cancelPersist () {
    clearTimeout(timer)
    timer = null
  }

  /** Restores the defaults and forgets the stored draft. Best-effort on storage. */
  async function reset () {
    cancelPersist()
    draft.value = defaults()
    replyTarget.value = null
    fieldErrors.value = {}
    await getKV().remove(KEYS.draft).catch(() => {})
  }

  /**
   * `reset()`, and back to single mode with no multi rows. Does nothing while
   * staking, so a stake in flight is always queued or shown. The answers of a
   * suggest or distill still out are dropped and their buttons freed at once.
   * While a `load()` is reading, every draft field is marked as edited so
   * that read keeps the cleared fields; a read that finds no speaker leaves
   * those marks until `forgetAccount()`.
   */
  async function clear () {
    if (staking.value) return
    generation++
    suggesting.value = false
    distilling.value = false
    mode.value = 'single'
    multi.value = []
    if (reading) for (const key of Object.keys(DRAFT_FIELDS)) dirty.add(key)
    await reset()
  }

  /**
   * Restores the defaults in memory, empties the multi rows, drops a pending
   * save and the answers of requests still out (freeing suggest and distill),
   * and makes the next `load()` read again. The stored draft is left for its
   * owner.
   */
  function forgetAccount () {
    cancelPersist()
    generation++
    suggesting.value = false
    distilling.value = false
    loading = null
    dirty.clear()
    draft.value = defaults()
    replyTarget.value = null
    mode.value = 'single'
    multi.value = []
    fieldErrors.value = {}
  }

  function setReplyTarget (entry) {
    update({ reply_to: entry?.id ?? null, peer_id: entry?.remote ? entry.peer_id ?? null : null })
    replyTarget.value = entry
      ? { id: entry.id, thought: entry.thought ?? '', speaker: entry.username ?? '' }
      : null
  }

  /** Adds `{ id, peer_id?, preview? }` unless its id is not a thought id or is already referenced. */
  function addReference (reference) {
    if (!isThoughtId(reference?.id) || draft.value.references.some((r) => r.id === reference.id)) return
    update({ references: [...draft.value.references, reference] })
  }

  function removeReference (id) {
    update({ references: draft.value.references.filter((r) => r.id !== id) })
  }

  async function suggest () {
    if (suggesting.value) return
    suggesting.value = true
    fieldErrors.value = {}
    const started = generation
    const { thought, tier, type } = draft.value
    try {
      const s = await useRhizome().suggest({ thought, tier, provided_type: type })
      // A suggestion describes the text it was asked about.
      if (started !== generation || draft.value.thought !== thought) return
      const patch = {}
      if (ALLOWED_TYPES.includes(s.type)) patch.type = s.type
      if (normalizeDomain(s.domain, null)) patch.domain = normalizeDomain(s.domain)
      if (Number.isFinite(s.verity)) patch.verity = clamp(s.verity, 0, 1)
      if (Number.isFinite(s.valence)) patch.valence = clamp(s.valence, -1, 1)
      if (nonEmpty(s.iris_assessment_receipt)) patch.iris_assessment_receipt = s.iris_assessment_receipt
      update(patch)
    } catch (err) {
      fieldErrors.value = { form: err.message }
      expireOnAuth(err)
    } finally {
      // A request dropped by a generation bump no longer owns the flag.
      if (started === generation) suggesting.value = false
    }
  }

  function row (fields) {
    return {
      key: nextKey++,
      thought: String(fields.thought ?? ''),
      type: ALLOWED_TYPES.includes(fields.type) ? fields.type : 'statement',
      domain: normalizeDomain(fields.domain, draft.value.domain),
      verity: clamp(fields.verity, 0, 1, 0.5),
      valence: clamp(fields.valence, -1, 1, 0),
      tier: ALLOWED_TIERS.includes(fields.tier) ? fields.tier : draft.value.tier,
      iris_assessment_receipt: nonEmpty(fields.iris_assessment_receipt) ? fields.iris_assessment_receipt : null,
      error: null
    }
  }

  async function distill (text) {
    if (distilling.value) return
    distilling.value = true
    fieldErrors.value = {}
    const started = generation
    try {
      const { thoughts } = await useRhizome().distill({ text, tier: draft.value.tier })
      if (started !== generation) return
      multi.value = thoughts.map(row)
      mode.value = 'multi'
    } catch (err) {
      fieldErrors.value = { form: err.message }
      expireOnAuth(err)
    } finally {
      // A request dropped by a generation bump no longer owns the flag.
      if (started === generation) distilling.value = false
    }
  }

  function addRow () {
    multi.value.push(row({}))
    return multi.value[multi.value.length - 1]
  }

  function updateRow (key, patch) {
    const target = multi.value.find((r) => r.key === key)
    if (!target) return
    if ('thought' in patch && patch.thought !== target.thought) {
      patch = { iris_assessment_receipt: null, error: null, ...patch }
    }
    Object.assign(target, patch)
  }

  function removeRow (key) {
    multi.value = multi.value.filter((r) => r.key !== key)
  }

  function expireOnAuth (err) {
    if (err.kind === 'auth') session.expire()
  }

  /**
   * Queues `payload` in the outbox after a network failure and resolves true;
   * without an authenticated speaker to queue it under, it resolves false.
   * Only an error flagged `data.unsent` proves nothing was sent; any other
   * network failure may have landed, so the outbox checks before resending.
   * Otherwise drops the receipt of a `validation` rejection whose payload
   * carried one, since an expired or foreign receipt would fail every retry,
   * ends the session on `auth`, and resolves false.
   */
  async function handleStakeError (err, target, payload) {
    if (isQueueable(err)) {
      const attempts = err.data?.unsent ? 0 : 1
      return useOutboxStore().enqueue('stake', payload, { attempts }).then(() => true, () => false)
    }
    if (err.kind === 'validation' && payload.iris_assessment_receipt) target.iris_assessment_receipt = null
    expireOnAuth(err)
    return false
  }

  /**
   * Stakes `target` (the draft by default). Resolves the entry; `{ queued:
   * true }` when it went to the outbox, which resets the draft like a stake;
   * or null when it was not staked. A failure after `forgetAccount()` is
   * neither queued nor shown.
   */
  async function stakeOne (target = draft.value) {
    if (staking.value) return null
    staking.value = true
    fieldErrors.value = {}
    const started = generation
    const payload = stakePayload(target)
    try {
      const entry = await useRhizome().stake(payload)
      if (target === draft.value) await reset()
      return entry
    } catch (err) {
      if (started !== generation) return null
      if (await handleStakeError(err, target, payload)) {
        if (target === draft.value) await reset()
        return { queued: true }
      }
      fieldErrors.value = { [err.kind === 'validation' ? 'thought' : 'form']: err.message }
      return null
    } finally {
      staking.value = false
    }
  }

  /**
   * Stakes the rows in order, removing each one staked or queued in the
   * outbox. The first other failure stops the run and stays, marked;
   * `forgetAccount()` stops it with nothing more staked or queued.
   * Resolves `{ staked, queued, failed }`. `mode` is left as it is: the
   * multi editor reports the run first, which it cannot do once unmounted.
   */
  async function stakeMulti () {
    const staked = []
    let queued = 0
    if (staking.value) return { staked, queued, failed: null }
    staking.value = true
    fieldErrors.value = {}
    const started = generation
    try {
      for (const current of [...multi.value]) {
        if (started !== generation) break
        const payload = stakePayload(current)
        try {
          staked.push(await useRhizome().stake(payload))
        } catch (err) {
          if (started !== generation) break
          if (!(await handleStakeError(err, current, payload))) {
            current.error = err.message
            return { staked, queued, failed: current }
          }
          queued++
        }
        removeRow(current.key)
      }
      return { staked, queued, failed: null }
    } finally {
      staking.value = false
    }
  }

  return {
    draft,
    replyTarget,
    mode,
    multi,
    suggesting,
    distilling,
    staking,
    fieldErrors,
    load,
    update,
    cancelPersist,
    reset,
    clear,
    forgetAccount,
    setReplyTarget,
    addReference,
    removeReference,
    suggest,
    distill,
    addRow,
    updateRow,
    removeRow,
    stakeOne,
    stakeMulti
  }
})

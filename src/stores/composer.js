import { defineStore } from 'pinia'
import { ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { ALLOWED_TIERS, ALLOWED_TYPES, normalizeDomain } from 'src/constants/fourthought.js'
import { DRAFT_FIELDS, clamp, isThoughtId, nonEmpty, stakePayload } from 'src/services/rhizome/stake.js'

const PERSIST_MS = 500

/**
 * The thought being written, persisted (debounced) under `KEYS.draft`, plus
 * the rows of a multi-thought stake. The IRIS receipt stays in memory only.
 * Stake failures land in `fieldErrors`:
 * validation messages on `thought`, everything else on `form`. A network
 * failure is rethrown after the draft is kept.
 */
export const useComposerStore = defineStore('composer', () => {
  const settings = useSettingsStore()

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
  let timer = null
  let nextKey = 1
  // Fields set since the running `load()` started; the stored values are older.
  const dirty = new Set()

  function persist () {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      const { iris_assessment_receipt: _receipt, ...stored } = JSON.parse(JSON.stringify(draft.value))
      getKV().set(KEYS.draft, stored).catch(() => {})
    }, PERSIST_MS)
  }

  async function read () {
    dirty.clear()
    await settings.load()
    let saved
    try {
      saved = await getKV().get(KEYS.draft)
    } catch {
      return false
    }
    const next = defaults()
    for (const key of dirty) next[key] = draft.value[key]
    if (saved && typeof saved === 'object') {
      for (const [key, valid] of Object.entries(DRAFT_FIELDS)) {
        if (!dirty.has(key) && valid(saved[key])) next[key] = saved[key]
      }
      next.references = next.references.filter((r) => r && isThoughtId(r.id))
    }
    draft.value = next
    if (next.reply_to !== null && !replyTarget.value) replyTarget.value = { id: next.reply_to, thought: '', speaker: '' }
    return true
  }

  /** Reads the stored draft once; a read that failed is not kept, and never rejects. */
  function load () {
    if (!loading) {
      loading = read().then((ok) => {
        if (!ok) loading = null
      })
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

  /** Restores the defaults and forgets the stored draft. Best-effort on storage. */
  async function reset () {
    clearTimeout(timer)
    timer = null
    draft.value = defaults()
    replyTarget.value = null
    fieldErrors.value = {}
    await getKV().remove(KEYS.draft).catch(() => {})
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
    const { thought, tier, type } = draft.value
    try {
      const s = await useRhizome().suggest({ thought, tier, provided_type: type })
      // A suggestion describes the text it was asked about.
      if (draft.value.thought !== thought) return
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
      suggesting.value = false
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
    try {
      const { thoughts } = await useRhizome().distill({ text, tier: draft.value.tier })
      multi.value = thoughts.map(row)
      mode.value = 'multi'
    } catch (err) {
      fieldErrors.value = { form: err.message }
      expireOnAuth(err)
    } finally {
      distilling.value = false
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
    if (err.kind === 'auth') useSessionStore().expire()
  }

  /**
   * Drops the receipt of a `validation` rejection whose payload carried one,
   * since an expired or foreign receipt would fail every retry. Ends the
   * session on `auth`; rethrows `network`, after the caller kept the draft.
   */
  function handleStakeError (err, target, payload) {
    if (err.kind === 'validation' && payload.iris_assessment_receipt) target.iris_assessment_receipt = null
    expireOnAuth(err)
    if (err.kind === 'network') throw err
  }

  /** Stakes `target` (the draft by default). Resolves the entry, or null when it was not staked. */
  async function stakeOne (target = draft.value) {
    if (staking.value) return null
    staking.value = true
    fieldErrors.value = {}
    const payload = stakePayload(target)
    try {
      const entry = await useRhizome().stake(payload)
      if (target === draft.value) await reset()
      return entry
    } catch (err) {
      fieldErrors.value = { [err.kind === 'validation' ? 'thought' : 'form']: err.message }
      handleStakeError(err, target, payload)
      return null
    } finally {
      staking.value = false
    }
  }

  /** Stakes the rows in order, removing each one staked; the first failure stops and stays, marked. */
  async function stakeMulti () {
    const staked = []
    if (staking.value) return { staked, failed: null }
    staking.value = true
    fieldErrors.value = {}
    try {
      for (const current of [...multi.value]) {
        const payload = stakePayload(current)
        try {
          staked.push(await useRhizome().stake(payload))
          removeRow(current.key)
        } catch (err) {
          current.error = err.message
          handleStakeError(err, current, payload)
          return { staked, failed: current }
        }
      }
      mode.value = 'single'
      return { staked, failed: null }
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
    reset,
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

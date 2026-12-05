import { defineStore } from 'pinia'
import { ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { ALLOWED_TIERS, ALLOWED_TYPES, normalizeDomain } from 'src/constants/fourthought.js'

const PERSIST_MS = 500
const STAKE_PREFIX = 'fourthought:stake:'

const clamp = (value, lo, hi, fallback) => (Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : fallback)
const inRange = (value, lo, hi) => Number.isFinite(value) && value >= lo && value <= hi
const nonEmpty = (value) => typeof value === 'string' && value !== ''

/** A thought id Rhizome accepts: a positive integer, or a portable `fourthought:stake:` id. */
const isThoughtId = (value) => (Number.isInteger(value) && value > 0) ||
  (typeof value === 'string' && value.startsWith(STAKE_PREFIX) && value.length > STAKE_PREFIX.length)

function idFromText (text) {
  const value = String(text ?? '').trim()
  if (/^\d+$/.test(value) && Number(value) > 0) return Number(value)
  return isThoughtId(value) ? value : null
}

/**
 * The thought id in a Jot thread URL, `<nodeUrl>/t/<id>` with an optional
 * query or fragment, or null for any other text.
 */
export function threadId (text, nodeUrl) {
  const value = String(text ?? '').trim()
  if (!nodeUrl || !value.startsWith(`${nodeUrl}/t/`)) return null
  const raw = value.slice(nodeUrl.length + 3).split(/[?#]/)[0]
  try {
    return idFromText(decodeURIComponent(raw))
  } catch {
    return null
  }
}

/** The thought id in pasted text: an id, or a thread URL on `nodeUrl`. Null otherwise. */
export function parseReference (text, nodeUrl) {
  return idFromText(text) ?? threadId(text, nodeUrl)
}

/**
 * The `/stake` body for a draft. Questions carry no verity of their own and
 * send 0.5; verity and valence are clamped; `peer_id` and the IRIS receipt
 * are sent only when set.
 */
export function stakePayload (draft) {
  const payload = {
    thought: String(draft.thought ?? '').trim(),
    type: draft.type,
    domain: normalizeDomain(draft.domain),
    verity: draft.type === 'question' ? 0.5 : clamp(draft.verity, 0, 1, 0.5),
    valence: clamp(draft.valence, -1, 1, 0),
    tier: draft.tier,
    reply_to: draft.reply_to ?? null,
    references: (draft.references ?? []).map((reference) => reference.id)
  }
  if (draft.peer_id) payload.peer_id = draft.peer_id
  if (nonEmpty(draft.iris_assessment_receipt)) payload.iris_assessment_receipt = draft.iris_assessment_receipt
  return payload
}

// Field validators for a stored draft; a field that fails keeps its default.
const VALID = {
  thought: (v) => typeof v === 'string',
  type: (v) => ALLOWED_TYPES.includes(v),
  domain: (v) => normalizeDomain(v, null) === v,
  verity: (v) => inRange(v, 0, 1),
  valence: (v) => inRange(v, -1, 1),
  tier: (v) => ALLOWED_TIERS.includes(v),
  reply_to: isThoughtId,
  peer_id: nonEmpty,
  references: Array.isArray,
  iris_assessment_receipt: nonEmpty
}

/**
 * The thought being written, persisted (debounced) under `KEYS.draft`, plus
 * the rows of a multi-thought stake. Stake failures land in `fieldErrors`:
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
      getKV().set(KEYS.draft, JSON.parse(JSON.stringify(draft.value))).catch(() => {})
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
      for (const [key, valid] of Object.entries(VALID)) {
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

  function addReference (reference) {
    if (draft.value.references.some((r) => r.id === reference.id)) return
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
      const patch = {}
      if (ALLOWED_TYPES.includes(s.type)) patch.type = s.type
      if (normalizeDomain(s.domain, null)) patch.domain = normalizeDomain(s.domain)
      if (Number.isFinite(s.verity)) patch.verity = clamp(s.verity, 0, 1)
      if (Number.isFinite(s.valence)) patch.valence = clamp(s.valence, -1, 1)
      if (nonEmpty(s.iris_assessment_receipt) && draft.value.thought === thought) {
        patch.iris_assessment_receipt = s.iris_assessment_receipt
      }
      update(patch)
    } catch (err) {
      fieldErrors.value = { form: err.message }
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

  /** Ends the session on `auth`; rethrows `network`, after the caller kept the draft. */
  function handleStakeError (err) {
    if (err.kind === 'auth') useSessionStore().expire()
    if (err.kind === 'network') throw err
  }

  /** Stakes `target` (the draft by default). Resolves the entry, or null when it was not staked. */
  async function stakeOne (target = draft.value) {
    if (staking.value) return null
    staking.value = true
    fieldErrors.value = {}
    try {
      const entry = await useRhizome().stake(stakePayload(target))
      if (target === draft.value) await reset()
      return entry
    } catch (err) {
      fieldErrors.value = { [err.kind === 'validation' ? 'thought' : 'form']: err.message }
      handleStakeError(err)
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
        try {
          staked.push(await useRhizome().stake(stakePayload(current)))
          removeRow(current.key)
        } catch (err) {
          current.error = err.message
          handleStakeError(err)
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

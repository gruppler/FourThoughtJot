import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { isQueueable, useOutboxStore } from 'src/stores/outbox.js'
import { ALLOWED_TIERS, ALLOWED_TYPES, normalizeDomain } from 'src/constants/fourthought.js'
import { DRAFT_FIELDS, clamp, isThoughtId, nonEmpty, stakePayload } from 'src/services/rhizome/stake.js'
import { mentionsIn } from 'src/utils/mentions.js'
import { sentences } from 'src/utils/sentences.js'

const PERSIST_MS = 500

/**
 * The thoughts being written, persisted (debounced) under `KEYS.draft`.
 * `draft` is the one being edited, with the fields every thought shares
 * (domain, tier, the reply target); `others` are the rest, in order, with
 * the draft at `activeIndex` among them. Editing another thought swaps it
 * into the draft. The IRIS receipt stays in memory only.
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
/** JSON with object keys sorted, so equal values compare equal whatever their key order. */
function canonical (value) {
  return JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v))
}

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
    mentions: [],
    iris_assessment_receipt: null
  })

  const draft = ref(defaults())
  const replyTarget = ref(null)
  // What a reply took from its parent (domain and tier), and the draft's own from before.
  let taken = null
  // The thoughts not being edited, and the draft's place among them.
  const others = ref([])
  const activeIndex = ref(0)
  // The draft's key among the thoughts, kept as it moves in and out of `others`.
  let nextKey = 1
  const draftKey = ref(nextKey++)
  // Set when `others` changes before a read of the stored thoughts finishes.
  let othersEdited = false
  const suggesting = ref(false)
  // Rhizome's "Review" or "Stake directly", kept under its key: on unless turned off.
  const REVIEW_KEY = 'fourthought-iris-review'
  const readReview = () => {
    try { return globalThis.localStorage?.getItem(REVIEW_KEY) !== '0' } catch { return true }
  }
  const irisReview = ref(readReview())
  const reviewing = ref(false)
  const distilling = ref(false)
  const staking = ref(false)
  const fieldErrors = ref({})

  let loading = null
  // Reads of the stored draft still out; `clear()` guards against them.
  let reading = 0
  let timer = null
  // Bumped by `forgetAccount()` and `clear()`; a request started before the bump is dropped.
  let generation = 0
  // Fields set before the stored draft is applied; the stored values are older.
  const dirty = new Set()

  const owner = () => ({ speakerId: session.account?.speaker?.speaker_id ?? null, nodeUrl: session.nodeUrl })

  function ownedByCurrent (saved) {
    const { speakerId, nodeUrl } = owner()
    return Boolean(speakerId) && saved?.speakerId === speakerId && saved.nodeUrl === nodeUrl
  }

  // The draft as this page last stored it, as JSON, to know its own changes when they come back.
  let lastWritten
  let watching = false

  function write (edited) {
    const { iris_assessment_receipt: _receipt, ...stored } = JSON.parse(JSON.stringify(draft.value))
    const value = { ...edited, ...stored }
    if (others.value.length) {
      value.others = others.value.map(({ key: _key, error: _error, iris_assessment_receipt: _r, ...fields }) => JSON.parse(JSON.stringify(fields)))
      value.activeIndex = activeIndex.value
    }
    lastWritten = canonical(value)
    getKV().set(KEYS.draft, value).catch(() => {})
  }

  function persist () {
    clearTimeout(timer)
    const edited = owner()
    timer = setTimeout(() => {
      timer = null
      if (ownedByCurrent(edited)) write(edited)
    }, PERSIST_MS)
  }

  /** Stores a pending edit now, such as before another page opens to read it. */
  function flush () {
    if (!timer) return
    clearTimeout(timer)
    timer = null
    const edited = owner()
    if (ownedByCurrent(edited)) write(edited)
  }

  /**
   * The draft another page stored (the extension's popup, or another tab):
   * applied here too, so both show the same thought. This page's own edits
   * win while their save is pending, and its own writes are known and left alone.
   */
  function external (saved) {
    if (timer || staking.value || reading) return
    // Storage may hand back what this page wrote with its keys in another
    // order; that is still this page's own write.
    if (canonical(saved) === lastWritten) return
    lastWritten = canonical(saved)
    if (saved === undefined) {
      if (!owner().speakerId) return
      draft.value = defaults()
      others.value = []
      activeIndex.value = 0
      replyTarget.value = null
      fieldErrors.value = {}
      return
    }
    if (!ownedByCurrent(saved)) return
    const next = defaults()
    for (const [key, valid] of Object.entries(DRAFT_FIELDS)) {
      if (valid(saved[key])) next[key] = saved[key]
    }
    next.references = next.references.filter((r) => r && isThoughtId(r.id))
    next.mentions = mentionsIn(next.thought, next.mentions)
    draft.value = next
    restoreOthers(saved)
    if (next.reply_to === null) replyTarget.value = null
    else if (replyTarget.value?.id !== next.reply_to) replyTarget.value = { id: next.reply_to, thought: '', speaker: '' }
  }

  /** A thought other than the draft: its own fields, defaulted where invalid. */
  function row (fields = {}) {
    const thought = String(fields.thought ?? '')
    return {
      key: nextKey++,
      thought,
      type: ALLOWED_TYPES.includes(fields.type) ? fields.type : 'statement',
      verity: clamp(fields.verity, 0, 1, 0.5),
      valence: clamp(fields.valence, -1, 1, 0),
      references: Array.isArray(fields.references) ? fields.references.filter((r) => r && isThoughtId(r.id)) : [],
      mentions: mentionsIn(thought, Array.isArray(fields.mentions) ? fields.mentions : []),
      iris_assessment_receipt: nonEmpty(fields.iris_assessment_receipt) ? fields.iris_assessment_receipt : null,
      error: null
    }
  }

  function restoreOthers (saved) {
    const list = Array.isArray(saved?.others) ? saved.others.filter((r) => r && typeof r === 'object') : []
    // A thought keeps its key where one stands at its place, so a change from
    // elsewhere updates the strips in place rather than replacing them all.
    const keys = others.value.map((t) => t.key)
    others.value = list.map((fields, i) => (keys[i] === undefined ? row(fields) : { ...row(fields), key: keys[i] }))
    const index = saved?.activeIndex
    activeIndex.value = Number.isInteger(index) && index >= 0 && index <= list.length ? index : list.length
  }

  function changedOthers () {
    othersEdited = true
    persist()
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
      next.mentions = mentionsIn(next.thought, next.mentions)
      if (!othersEdited) restoreOthers(saved)
    }
    draft.value = next
    if (!owner().speakerId) return false
    dirty.clear()
    othersEdited = false
    if (next.reply_to !== null && !replyTarget.value) replyTarget.value = { id: next.reply_to, thought: '', speaker: '' }
    return true
  }

  /**
   * Reads the stored draft once, applying it only for its owner; a read that
   * failed or had no speaker to match is not kept. Never rejects.
   */
  function load () {
    if (!watching) {
      watching = true
      getKV().watch?.(KEYS.draft, external)
    }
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
  // Rhizome refuses a reply more visible than its parent (TIER_RANK in
  // fourthought_core.py), so a reply's tier is held to its parent's at most.
  const tierLimit = computed(() => {
    const tier = replyTarget.value?.tier
    return ALLOWED_TIERS.includes(tier) ? tier : null
  })
  const allowsTier = (tier) => !tierLimit.value || ALLOWED_TIERS.indexOf(tier) <= ALLOWED_TIERS.indexOf(tierLimit.value)

  function update (patch) {
    if ('tier' in patch && !allowsTier(patch.tier)) patch = { ...patch, tier: tierLimit.value }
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
    lastWritten = undefined
    draft.value = defaults()
    others.value = []
    activeIndex.value = 0
    replyTarget.value = null
    taken = null
    fieldErrors.value = {}
    await getKV().remove(KEYS.draft).catch(() => {})
  }

  /**
   * `reset()`: one empty thought again. Does nothing while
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
    reviewing.value = false
    distilling.value = false
    othersEdited = true
    if (reading) for (const key of Object.keys(DRAFT_FIELDS)) dirty.add(key)
    await reset()
  }

  /**
   * Restores the defaults in memory, drops the other thoughts and a pending
   * save and the answers of requests still out (freeing suggest and distill),
   * and makes the next `load()` read again. The stored draft is left for its
   * owner.
   */
  function forgetAccount () {
    cancelPersist()
    generation++
    suggesting.value = false
    reviewing.value = false
    distilling.value = false
    loading = null
    dirty.clear()
    draft.value = defaults()
    replyTarget.value = null
    others.value = []
    activeIndex.value = 0
    othersEdited = false
    fieldErrors.value = {}
  }

  /**
   * Makes the draft a reply to `entry`, in its domain and tier, so whoever
   * can read the thought finds the answer; or, with null, no reply, back in
   * the domain and tier it had. One chosen meanwhile stays.
   */
  function setReplyTarget (entry) {
    const own = (key) => (taken?.parent[key] && draft.value[key] === taken.parent[key] ? taken.own[key] : draft.value[key])
    const before = { domain: own('domain'), tier: own('tier') }
    const parent = {
      domain: entry ? normalizeDomain(entry.domain, null) : null,
      tier: ALLOWED_TIERS.includes(entry?.tier) ? entry.tier : null
    }
    taken = entry ? { parent, own: before } : null
    replyTarget.value = entry
      ? { id: entry.id, thought: entry.thought ?? '', speaker: entry.username ?? entry.local_username ?? '', tier: entry.tier ?? null, type: entry.type ?? '' }
      : null
    // After the target, whose tier is the limit `update` holds to.
    update({
      reply_to: entry?.id ?? null,
      peer_id: entry?.remote ? entry.peer_id ?? null : null,
      domain: parent.domain ?? before.domain,
      tier: parent.tier ?? before.tier
    })
  }

  /** Adds `{ id, peer_id?, preview?, type? }` unless its id is not a thought id or is already referenced. */
  function addReference (reference) {
    if (!isThoughtId(reference?.id) || draft.value.references.some((r) => r.id === reference.id)) return
    update({ references: [...draft.value.references, reference] })
  }

  function removeReference (id) {
    update({ references: draft.value.references.filter((r) => r.id !== id) })
  }

  /**
   * Puts `text` (the thought with `@name` written in) and remembers which
   * speaker `mention` (`{ node_id, speaker_id, name }`) names. Speakers whose
   * names have left the text are dropped.
   */
  function addMention (mention, text) {
    const mentions = mentionsIn(text, [...draft.value.mentions.filter((m) => !(m.node_id === mention.node_id && m.speaker_id === mention.speaker_id)), mention])
    update({ thought: text, mentions })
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
      // A reply stays where its parent is.
      if (draft.value.reply_to === null && normalizeDomain(s.domain, null)) patch.domain = normalizeDomain(s.domain)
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

  /** Chooses whether staking asks Iris to review first, and remembers it. */
  function setIrisReview (on) {
    irisReview.value = Boolean(on)
    try { globalThis.localStorage?.setItem(REVIEW_KEY, on ? '1' : '0') } catch {}
  }

  /**
   * Asks Iris to label the draft, as Rhizome's Review does, without changing
   * it: resolves `{ mine, iris, reason, receipt }`, where `mine` is the draft's
   * own labels and `iris` the same with Iris's type, verity and valence (the
   * domain and tier stay the speaker's). Resolves null if the draft changed
   * meanwhile. Rejects with the node's error; nothing is staked either way.
   */
  async function review () {
    if (reviewing.value) return null
    reviewing.value = true
    fieldErrors.value = {}
    const started = generation
    const { thought, tier, type, domain, verity, valence } = draft.value
    const mine = { type, domain, tier, verity, valence }
    try {
      const s = await useRhizome().suggest({ thought, tier, provided_type: type })
      if (started !== generation || draft.value.thought !== thought) return null
      return {
        mine,
        iris: {
          ...mine,
          ...(ALLOWED_TYPES.includes(s.type) ? { type: s.type } : {}),
          ...(Number.isFinite(s.verity) ? { verity: clamp(s.verity, 0, 1) } : {}),
          ...(Number.isFinite(s.valence) ? { valence: clamp(s.valence, -1, 1) } : {})
        },
        reason: typeof s.type_reason === 'string' ? s.type_reason : '',
        receipt: nonEmpty(s.iris_assessment_receipt) ? s.iris_assessment_receipt : null
      }
    } catch (err) {
      expireOnAuth(err)
      throw err
    } finally {
      if (started === generation) reviewing.value = false
    }
  }

  /** The draft's own fields as a thought among the others, keeping its key. */
  function pack () {
    const d = draft.value
    return { ...row(d), key: draftKey.value }
  }

  /** Makes `thought` the draft, leaving the shared fields as they are. */
  function unpack (thought) {
    const { thought: text, type, verity, valence, references, mentions, iris_assessment_receipt: receipt } = thought
    update({ thought: text, type, verity, valence, references: [...references], mentions: [...mentions] })
    // The receipt still matches its text; `update` drops it for a new thought.
    draft.value.iris_assessment_receipt = receipt ?? null
    draftKey.value = thought.key
  }

  /** Every thought in order, the draft (packed) at its place. */
  function allThoughts () {
    return [...others.value.slice(0, activeIndex.value), pack(), ...others.value.slice(activeIndex.value)]
  }

  /** Sets the thoughts, editing the one at `index`. */
  function setThoughts (list, index) {
    const active = list[index]
    others.value = list.filter((_, i) => i !== index)
    activeIndex.value = index
    unpack(active)
    changedOthers()
  }

  /** How many thoughts there are, the draft included. */
  const thoughtCount = computed(() => others.value.length + 1)

  /** Starts a new, empty thought after the draft and edits it. Its type follows the draft's. */
  function addThought () {
    if (staking.value) return
    const list = allThoughts()
    list.splice(activeIndex.value + 1, 0, row({ type: draft.value.type }))
    setThoughts(list, activeIndex.value + 1)
  }

  /** Edits the thought with `key`, putting the draft back in its place. */
  function focusThought (key) {
    if (staking.value || key === draftKey.value) return
    const list = allThoughts()
    const index = list.findIndex((t) => t.key === key)
    if (index >= 0) setThoughts(list, index)
  }

  /** Moves the thought with `key` to `index` in the list, keeping the one being edited. */
  function moveThought (key, index) {
    if (staking.value) return
    const list = allThoughts()
    const from = list.findIndex((t) => t.key === key)
    if (from < 0 || index < 0 || index >= list.length || index === from) return
    list.splice(index, 0, ...list.splice(from, 1))
    const active = list.findIndex((t) => t.key === draftKey.value)
    others.value = list.filter((_, i) => i !== active)
    activeIndex.value = active
    changedOthers()
  }

  /**
   * Removes the thought with `key`. Removing the draft edits its neighbour
   * (the next, else the previous); the last thought only empties.
   */
  function removeThought (key) {
    if (staking.value) return
    if (key !== draftKey.value) {
      const index = others.value.findIndex((t) => t.key === key)
      if (index < 0) return
      others.value = others.value.filter((t) => t.key !== key)
      if (index < activeIndex.value) activeIndex.value--
      changedOthers()
      return
    }
    if (!others.value.length) {
      update({ thought: '', verity: 0.5, valence: 0, references: [], mentions: [] })
      return
    }
    const list = allThoughts().filter((t) => t.key !== key)
    setThoughts(list, Math.min(activeIndex.value, list.length - 1))
  }

  /**
   * Splits the draft at Rhizome's sentence ends: the draft keeps the first
   * sentence (and its references), and each other sentence follows it as a
   * thought of the same type, verity and valence. Each keeps the mentions
   * its own text names.
   */
  function splitDraft () {
    if (staking.value) return
    const parts = sentences(draft.value.thought)
    if (parts.length < 2) return
    const { type, verity, valence, mentions } = draft.value
    const list = allThoughts()
    const index = activeIndex.value
    list[index] = { ...list[index], thought: parts[0], mentions: mentionsIn(parts[0], mentions), iris_assessment_receipt: null }
    list.splice(index + 1, 0, ...parts.slice(1).map((thought) => row({ thought, type, verity, valence, mentions: mentionsIn(thought, mentions) })))
    setThoughts(list, index)
  }

  /**
   * Asks Iris to distill the draft's text into separate thoughts, which take
   * its place: the draft becomes the first (keeping its references) and the
   * rest follow it. Domain and tier stay the composer's.
   */
  async function distill () {
    if (distilling.value || staking.value) return
    const text = draft.value.thought
    if (!text.trim()) return
    distilling.value = true
    fieldErrors.value = {}
    const started = generation
    try {
      const { thoughts } = await useRhizome().distill({ text, tier: draft.value.tier })
      if (started !== generation || draft.value.thought !== text || !thoughts?.length) return
      const rows = thoughts.map(row)
      const list = allThoughts()
      const index = activeIndex.value
      list.splice(index, 1, { ...rows[0], key: draftKey.value, references: draft.value.references }, ...rows.slice(1))
      setThoughts(list, index)
    } catch (err) {
      fieldErrors.value = { form: err.message }
      expireOnAuth(err)
    } finally {
      // A request dropped by a generation bump no longer owns the flag.
      if (started === generation) distilling.value = false
    }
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
   * Stakes every thought in order, each with the shared domain, tier and
   * reply target, removing each one staked or queued in the outbox. The first
   * other failure stops the run: that thought becomes the draft, with its
   * error, and the rest stay. `forgetAccount()` stops it with nothing more
   * staked or queued. Resolves `{ staked, queued, failed }`; a complete run
   * leaves one empty thought.
   */
  async function stakeAll () {
    const staked = []
    let queued = 0
    if (staking.value) return { staked, queued, failed: null }
    staking.value = true
    fieldErrors.value = {}
    const started = generation
    const { domain, tier, reply_to: replyTo, peer_id: peerId } = draft.value
    let remaining = allThoughts()
    try {
      while (remaining.length) {
        if (started !== generation) return { staked, queued, failed: null }
        const current = remaining[0]
        const payload = stakePayload({ ...current, domain, tier, reply_to: replyTo, peer_id: peerId })
        try {
          staked.push(await useRhizome().stake(payload))
        } catch (err) {
          if (started !== generation) return { staked, queued, failed: null }
          if (!(await handleStakeError(err, current, payload))) {
            setThoughts(remaining, 0)
            fieldErrors.value = { [err.kind === 'validation' ? 'thought' : 'form']: err.message }
            return { staked, queued, failed: current }
          }
          queued++
        }
        remaining = remaining.slice(1)
      }
      await reset()
      return { staked, queued, failed: null }
    } finally {
      staking.value = false
    }
  }

  return {
    flush,
    draft,
    replyTarget,
    tierLimit,
    allowsTier,
    others,
    activeIndex,
    draftKey,
    thoughtCount,
    suggesting,
    irisReview,
    reviewing,
    setIrisReview,
    review,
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
    addMention,
    suggest,
    distill,
    addThought,
    focusThought,
    removeThought,
    moveThought,
    splitDraft,
    stakeOne,
    stakeAll
  }
})

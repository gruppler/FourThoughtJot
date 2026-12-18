import { ALLOWED_TIERS, ALLOWED_TYPES, normalizeDomain } from 'src/constants/fourthought.js'
import { mentionsIn } from 'src/utils/mentions.js'
import { citedIds } from 'src/utils/cited.js'

const STAKE_PREFIX = 'fourthought:stake:'

/** `value` limited to `[lo, hi]`, or `fallback` when it is not a finite number. */
export const clamp = (value, lo, hi, fallback) => (Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : fallback)
export const inRange = (value, lo, hi) => Number.isFinite(value) && value >= lo && value <= hi
export const nonEmpty = (value) => typeof value === 'string' && value !== ''

/** A thought id Rhizome accepts: a positive integer, or a portable `fourthought:stake:` id. */
export const isThoughtId = (value) => (Number.isInteger(value) && value > 0) ||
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
 * send 0.5; verity and valence are clamped; `peer_id`, the IRIS receipt and
 * `mentions` (the speakers still named in the text) are sent only when set.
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
    references: citedIds({ reply_to: draft.reply_to, references: (draft.references ?? []).map((reference) => reference.id) })
  }
  const mentions = mentionsIn(payload.thought, draft.mentions)
  if (mentions.length) payload.mentions = mentions
  if (draft.peer_id) payload.peer_id = draft.peer_id
  if (nonEmpty(draft.iris_assessment_receipt)) payload.iris_assessment_receipt = draft.iris_assessment_receipt
  return payload
}

/**
 * Validators for the fields of a stored draft. The IRIS receipt is absent:
 * receipts expire and are bound to the account, so they are never stored.
 */
export const DRAFT_FIELDS = Object.freeze({
  thought: (v) => typeof v === 'string',
  type: (v) => ALLOWED_TYPES.includes(v),
  domain: (v) => normalizeDomain(v, null) === v,
  verity: (v) => inRange(v, 0, 1),
  valence: (v) => inRange(v, -1, 1),
  tier: (v) => ALLOWED_TIERS.includes(v),
  reply_to: isThoughtId,
  peer_id: nonEmpty,
  references: Array.isArray,
  mentions: Array.isArray
})

import { speakerName } from './speaker-name.js'

// Discord's mention markup, as thoughts staked through a Discord bot carry it:
// users `<@id>` or `<@!id>`, roles `<@&id>`, channels `<#id>`.
const MENTION = /<(@!?|@&|#)(\d{5,25})>/g

// Ends a speaker mention: anything but a letter, digit or underscore after the name.
const NAME_END = /[\p{L}\p{N}_]/u

/** Whether `@name` stands in `text` as a whole name, not the start of a longer word. */
export function hasMention (text, name) {
  const source = String(text ?? '')
  const token = `@${name}`
  for (let at = source.indexOf(token); at >= 0; at = source.indexOf(token, at + 1)) {
    if (!NAME_END.test(source.charAt(at + token.length))) return true
  }
  return false
}

/**
 * The speakers a thought names, `{ node_id, speaker_id, name }` (Rhizome's
 * `mentions`), each kept once and only while `@name` is still in `text`.
 */
export function mentionsIn (text, mentions = [], limit = 20) {
  const seen = new Set()
  const kept = []
  for (const m of Array.isArray(mentions) ? mentions : []) {
    if (!m?.node_id || !m?.speaker_id || !m?.name) continue
    const key = `${m.node_id}\n${m.speaker_id}`
    if (seen.has(key) || !hasMention(text, m.name)) continue
    seen.add(key)
    kept.push({ node_id: m.node_id, speaker_id: m.speaker_id, name: m.name })
  }
  return kept.slice(0, limit)
}

// Splits a run of plain text at each `@name` of `mentions`, the longest names first.
function speakerParts (text, mentions) {
  const byName = [...mentions].sort((a, b) => b.name.length - a.name.length)
  const parts = []
  let run = ''
  for (let i = 0; i < text.length;) {
    const m = text[i] === '@' && byName.find((x) => text.startsWith(x.name, i + 1) && !NAME_END.test(text.charAt(i + 1 + x.name.length)))
    if (m) {
      if (run) parts.push({ text: run })
      run = ''
      parts.push({ mention: { kind: 'speaker', name: m.name, node_id: m.node_id, speaker_id: m.speaker_id } })
      i += m.name.length + 1
    } else {
      run += text[i]
      i += 1
    }
  }
  if (run) parts.push({ text: run })
  return parts
}

/**
 * Splits `text` into `{ text }` runs and `{ mention }` parts. Discord markup
 * gives `{ id, kind: 'user' | 'role' | 'channel', name }`, a user's name from
 * `nameOf(id)` (null when not known); each `@name` of a speaker in
 * `mentions` gives `{ kind: 'speaker', name, node_id, speaker_id }`.
 */
export function mentionParts (text, nameOf = () => null, mentions = []) {
  const speakers = mentionsIn(text, mentions)
  return discordParts(text, nameOf).flatMap((part) => (part.text && speakers.length ? speakerParts(part.text, speakers) : [part]))
}

function discordParts (text, nameOf) {
  const parts = []
  let last = 0
  const source = String(text ?? '')
  for (const match of source.matchAll(MENTION)) {
    if (match.index > last) parts.push({ text: source.slice(last, match.index) })
    const kind = match[1] === '#' ? 'channel' : match[1] === '@&' ? 'role' : 'user'
    parts.push({ mention: { id: match[2], kind, name: kind === 'user' ? nameOf(match[2]) : null } })
    last = match.index + match[0].length
  }
  if (last < source.length) parts.push({ text: source.slice(last) })
  return parts
}

/** How a mention reads: `@name`, or `@user`, `@role`, `#channel` when unnamed. */
export const mentionLabel = ({ kind, name }) =>
  kind === 'channel' ? '#channel' : `@${speakerName(name) || (kind === 'role' ? 'role' : 'user')}`

/** `text` with each mention as plain text, for previews. */
export const mentionText = (text, nameOf) =>
  discordParts(text, nameOf).map((part) => part.text ?? mentionLabel(part.mention)).join('')

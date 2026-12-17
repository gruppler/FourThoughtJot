import { useSessionStore } from 'src/stores/session.js'

const PREFIX = 'fourthought-proposal-edits:'

/**
 * Edits made to Iris's proposals before staking them, kept in this browser
 * per speaker and node so a refresh does not lose them: by proposal id,
 * `{ edits, editing }` (the changed fields, and whether the editor was open).
 */
function key () {
  const session = useSessionStore()
  const speaker = session.account?.speaker?.speaker_id
  return speaker ? `${PREFIX}${session.nodeUrl}\n${speaker}` : null
}

function readAll () {
  const k = key()
  if (!k) return {}
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(k) ?? 'null')
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  } catch {
    return {}
  }
}

function writeAll (all) {
  const k = key()
  if (!k) return
  try {
    if (Object.keys(all).length) globalThis.localStorage?.setItem(k, JSON.stringify(all))
    else globalThis.localStorage?.removeItem(k)
  } catch {}
}

/** What was kept for proposal `id`: `{ edits, editing }`, or null. */
export function keptEdits (id) {
  const kept = readAll()[id]
  return kept && typeof kept.edits === 'object' ? { edits: kept.edits, editing: Boolean(kept.editing) } : null
}

/** Keeps `edits` (and whether the editor is open) for proposal `id`; nothing to keep forgets it. */
export function keepEdits (id, edits, editing) {
  const all = readAll()
  if (Object.keys(edits ?? {}).length || editing) all[id] = { edits: edits ?? {}, editing: Boolean(editing) }
  else delete all[id]
  writeAll(all)
}

/** Forgets what was kept for every proposal but those in `ids` (still waiting). */
export function keepOnly (ids) {
  const waiting = new Set(ids.map(String))
  const all = readAll()
  const kept = Object.fromEntries(Object.entries(all).filter(([id]) => waiting.has(id)))
  if (Object.keys(kept).length !== Object.keys(all).length) writeAll(kept)
}

import { useSessionStore } from 'src/stores/session.js'

/**
 * Where the reader was in each list of the feed and each thread, kept in
 * this tab's `sessionStorage`, so a refresh does not lose it: Back after
 * reloading a thread returns to the same thought in the feed. Places belong
 * to the speaker and node they were saved under (a refresh learns the same
 * ones again; another account never reads them), and `forgetPlaces()`
 * drops them when the session ends. Only thought ids and offsets are kept.
 */
const KEY = 'jot:places'
/** Places kept of each kind; the least recently saved go first. */
export const MAX_PLACES = 50

function owner () {
  const session = useSessionStore()
  const id = session.account?.speaker?.speaker_id
  return id ? `${id}@${session.nodeUrl ?? ''}` : null
}

function read () {
  try {
    const data = JSON.parse(globalThis.sessionStorage?.getItem(KEY) ?? 'null')
    return data && data.owner === owner() ? data : null
  } catch {
    return null
  }
}

/** The place saved for `key` among `kind` ('feed' or 'thread'), or null. */
export function storedPlace (kind, key) {
  return read()?.[kind]?.[key] ?? null
}

/** Saves `place` for `key` among `kind`, or forgets it when `place` is null. Best effort. */
export function storePlace (kind, key, place) {
  const who = owner()
  if (!who) return
  try {
    const data = read() ?? { owner: who }
    const kept = { ...(data[kind] ?? {}) }
    delete kept[key]
    if (place) kept[key] = place
    const keys = Object.keys(kept)
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_PLACES))) delete kept[old]
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify({ ...data, owner: who, [kind]: kept }))
  } catch {}
}

/** Forgets every saved place (the session ending). */
export function forgetPlaces () {
  try {
    globalThis.sessionStorage?.removeItem(KEY)
  } catch {}
}

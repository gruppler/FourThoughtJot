/** Held while a context sends outbox items, so only one context sends at a time. */
export const FLUSH_LOCK = 'jot-outbox'
/** Held for each read-modify-write of the stored outbox items. */
export const ITEMS_LOCK = 'jot-outbox.items'

const local = new Map()

/**
 * Runs `fn` holding the Web Lock `name`, shared by every page, popup and
 * worker of the origin, and resolves its result. Where `navigator.locks` is
 * missing, callers in this context still run one at a time per name.
 */
export function withOutboxLock (fn, name = FLUSH_LOCK) {
  const locks = globalThis.navigator?.locks
  if (locks) return locks.request(name, () => fn())
  const run = (local.get(name) ?? Promise.resolve()).then(() => fn())
  local.set(name, run.catch(() => {}))
  return run
}

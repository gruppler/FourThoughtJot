import { idbKV } from './idb.js'
import { webextKV } from './webext.js'

export { idbKV, webextKV }

/** Every persisted key. */
export const KEYS = Object.freeze({
  nodeUrl: 'session.nodeUrl',
  account: 'session.account',
  settings: 'settings',
  draft: 'draft',
  outbox: 'outbox',
  feedLastPage: 'feed.lastPage',
  popupPrefill: 'popup.prefill'
})

let kv

/**
 * The install's key-value adapter: `storage.local` in the extension build,
 * IndexedDB otherwise. The first result is reused until `resetKV()`.
 */
export function getKV () {
  if (!kv) kv = process.env.MODE === 'bex' ? webextKV() : idbKV()
  return kv
}

/** Forgets the adapter chosen by `getKV()`. */
export function resetKV () {
  kv = undefined
}

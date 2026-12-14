const STORE = 'kv'
// Tells the app's other tabs, and this one, which key changed.
const CHANNEL = 'jot-kv'

function announce (dbName, key, value) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage({ dbName, key, value })
  channel.close()
}

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

/**
 * Settles when the transaction commits or aborts. A failed request aborts its
 * transaction and becomes `tx.error`, so `abort` covers request errors too;
 * `tx.error` is null after an explicit `abort()`.
 */
const settled = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve()
  tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'))
})

/**
 * Key-value adapter over one IndexedDB object store (`kv`, out-of-line keys).
 * The database opens on first use; the open promise is cached per adapter and
 * dropped when opening fails or another connection asks to change the version.
 * Each call resolves only once its transaction has committed.
 *
 * `watch(key, fn)` calls `fn(value)` whenever a tab of the app (this one
 * included) changes `key`, with undefined once it is removed, and returns a
 * function that stops it.
 *
 * @param {string} [dbName]
 * @returns {{ get(key: string): Promise<any>, set(key: string, value: any): Promise<void>, remove(key: string): Promise<void>, watch(key: string, fn: (value: any) => void): () => void }}
 */
export function idbKV (dbName = 'jot') {
  let opening
  const open = () => {
    if (!opening) {
      const req = indexedDB.open(dbName, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      opening = request(req).then(
        (db) => {
          db.onversionchange = () => { db.close(); opening = undefined }
          return db
        },
        (err) => { opening = undefined; throw err }
      )
    }
    return opening
  }
  const run = async (mode, fn) => {
    const db = await open()
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    await settled(tx)
    return req.result
  }

  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    set: async (key, value) => {
      await run('readwrite', (store) => store.put(value, key))
      announce(dbName, key, value)
    },
    remove: async (key) => {
      await run('readwrite', (store) => store.delete(key))
      announce(dbName, key, undefined)
    },
    watch: (key, fn) => {
      if (typeof BroadcastChannel === 'undefined') return () => {}
      const channel = new BroadcastChannel(CHANNEL)
      // Node's (in tests) would otherwise keep the process alive.
      channel.unref?.()
      channel.addEventListener('message', ({ data }) => {
        if (data?.dbName === dbName && data.key === key) fn(data.value)
      })
      return () => channel.close()
    }
  }
}

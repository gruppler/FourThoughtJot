const STORE = 'kv'

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

/**
 * Key-value adapter over one IndexedDB object store (`kv`, out-of-line keys).
 * The database opens on first use; the open promise is cached per adapter.
 *
 * @param {string} [dbName]
 * @returns {{ get(key: string): Promise<any>, set(key: string, value: any): Promise<void>, remove(key: string): Promise<void> }}
 */
export function idbKV (dbName = 'jot') {
  let opening
  const open = () => {
    if (!opening) {
      const req = indexedDB.open(dbName, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      opening = request(req)
    }
    return opening
  }
  const run = async (mode, fn) => {
    const db = await open()
    return request(fn(db.transaction(STORE, mode).objectStore(STORE)))
  }

  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    set: async (key, value) => { await run('readwrite', (store) => store.put(value, key)) },
    remove: async (key) => { await run('readwrite', (store) => store.delete(key)) }
  }
}

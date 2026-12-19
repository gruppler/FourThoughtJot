import { afterEach, describe, expect, it, vi } from 'vitest'
import { idbKV } from 'src/persistence/idb.js'

let n = 0
/** Unique database name per test, so no state leaks between cases. */
const uniqueName = () => `jot-test-${++n}-${Date.now()}`

const settle = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

/** Opens `name` at `version` directly, recording whether the open was blocked. */
async function openRaw (name, version) {
  const req = indexedDB.open(name, version)
  const blocked = vi.fn()
  req.onblocked = blocked
  const db = await settle(req)
  db.close()
  return { blocked }
}

/** Makes the next transaction abort right after its put request succeeds. */
function abortNextTransaction (error) {
  const original = IDBDatabase.prototype.transaction
  return vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (...args) {
    const tx = original.apply(this, args)
    if (error) Object.defineProperty(tx, 'error', { get: () => error })
    const objectStore = tx.objectStore.bind(tx)
    tx.objectStore = (name) => {
      const store = objectStore(name)
      const put = store.put.bind(store)
      store.put = (...putArgs) => {
        const req = put(...putArgs)
        req.addEventListener('success', () => tx.abort())
        return req
      }
      return store
    }
    return tx
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await settle(indexedDB.deleteDatabase('jot'))
})

describe('idbKV', () => {
  it('round-trips objects', async () => {
    const kv = idbKV(uniqueName())
    const value = { text: 'hello', tags: ['a', 'b'], nested: { at: new Date(0) } }
    await expect(kv.set('draft', value)).resolves.toBeUndefined()
    await expect(kv.get('draft')).resolves.toEqual(value)
  })

  it('resolves undefined for a missing key', async () => {
    const kv = idbKV(uniqueName())
    await expect(kv.get('nope')).resolves.toBeUndefined()
  })

  it('removes a key', async () => {
    const kv = idbKV(uniqueName())
    await kv.set('outbox', [1, 2])
    await expect(kv.remove('outbox')).resolves.toBeUndefined()
    await expect(kv.get('outbox')).resolves.toBeUndefined()
  })

  it('shares stored values between instances on the same database', async () => {
    const name = uniqueName()
    await idbKV(name).set('settings', { theme: 'dark' })
    await expect(idbKV(name).get('settings')).resolves.toEqual({ theme: 'dark' })
  })

  it('defaults to the "jot" database', async () => {
    await idbKV().set('settings', 1)
    await expect(idbKV('jot').get('settings')).resolves.toBe(1)
  })

  it('rejects a write whose transaction aborts', async () => {
    const kv = idbKV(uniqueName())
    abortNextTransaction()
    await expect(kv.set('draft', { text: 'lost' })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(kv.get('draft')).resolves.toBeUndefined()
  })

  it('rejects with the transaction error when one is set', async () => {
    const kv = idbKV(uniqueName())
    const quota = new DOMException('full', 'QuotaExceededError')
    abortNextTransaction(quota)
    await expect(kv.set('draft', 1)).rejects.toBe(quota)
  })

  it('rejects when the database cannot be opened, then retries on the next call', async () => {
    const name = uniqueName()
    await openRaw(name, 2)
    const kv = idbKV(name)
    await expect(kv.get('draft')).rejects.toMatchObject({ name: 'VersionError' })
    await settle(indexedDB.deleteDatabase(name))
    await expect(kv.get('draft')).resolves.toBeUndefined()
  })

  it('closes its connection when another asks to upgrade, and opens afresh on the next call', async () => {
    const name = uniqueName()
    const kv = idbKV(name)
    await kv.set('draft', 1)
    const { blocked } = await openRaw(name, 2)
    expect(blocked).not.toHaveBeenCalled()
    await expect(kv.get('draft')).rejects.toMatchObject({ name: 'VersionError' })
  })

  it("tells other tabs' watchers a key changed, until stopped", async () => {
    const name = uniqueName()
    const writer = idbKV(name)
    const seen = []
    const stop = idbKV(name).watch('draft', (value) => seen.push(value))
    const other = idbKV(uniqueName()).watch('draft', () => seen.push('other database'))
    await writer.set('draft', { thought: 'a' })
    await writer.set('settings', { a: 1 })
    await writer.remove('draft')
    await vi.waitFor(() => expect(seen).toEqual([{ thought: 'a' }, undefined]))
    stop()
    other()
    await writer.set('draft', { thought: 'b' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toHaveLength(2)
  })

  it('stores and watches quietly where the browser has no BroadcastChannel', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const kv = idbKV(uniqueName())
    const seen = []
    const stop = kv.watch('draft', (value) => seen.push(value))
    await kv.set('draft', { thought: 'a' })
    await kv.remove('draft')
    await expect(kv.get('draft')).resolves.toBeUndefined()
    expect(stop()).toBeUndefined()
    expect(seen).toEqual([])
  })
})

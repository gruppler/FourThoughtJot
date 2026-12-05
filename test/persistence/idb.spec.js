import { describe, expect, it } from 'vitest'
import { idbKV } from 'src/persistence/idb.js'

let n = 0
/** Unique database name per test, so no state leaks between cases. */
const uniqueName = () => `jot-test-${++n}-${Date.now()}`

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
    const kv = idbKV()
    await kv.set('settings', 1)
    await expect(kv.get('settings')).resolves.toBe(1)
    await kv.remove('settings')
  })

  it('rejects when the database cannot be opened', async () => {
    const name = uniqueName()
    await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 2)
      req.onsuccess = () => { req.result.close(); resolve() }
      req.onerror = () => reject(req.error)
    })
    await expect(idbKV(name).get('draft')).rejects.toMatchObject({ name: 'VersionError' })
  })
})

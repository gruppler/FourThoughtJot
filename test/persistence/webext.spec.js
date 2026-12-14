import { describe, expect, it } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { webextKV } from 'src/persistence/webext.js'

describe('webextKV', () => {
  it('round-trips objects through storage.local', async () => {
    const fake = installWebExt()
    const kv = webextKV()
    const value = { origin: 'https://node.example', list: [1, { a: 2 }] }
    await expect(kv.set('session.nodeUrl', value)).resolves.toBeUndefined()
    expect(fake.state.storage['session.nodeUrl']).toEqual(value)
    await expect(kv.get('session.nodeUrl')).resolves.toEqual(value)
  })

  it('resolves undefined for a missing key', async () => {
    installWebExt()
    await expect(webextKV().get('nope')).resolves.toBeUndefined()
  })

  it('removes a key', async () => {
    const fake = installWebExt()
    const kv = webextKV()
    await kv.set('draft', { text: 'x' })
    await expect(kv.remove('draft')).resolves.toBeUndefined()
    expect('draft' in fake.state.storage).toBe(false)
    await expect(kv.get('draft')).resolves.toBeUndefined()
  })

  it('resolves the storage area at call time', async () => {
    const kv = webextKV()
    const fake = installWebExt()
    await kv.set('settings', { a: 1 })
    expect(fake.storage.local.set).toHaveBeenCalledWith({ settings: { a: 1 } })
  })

  it('falls back to chrome when browser is absent', async () => {
    const fake = installWebExt()
    delete globalThis.browser
    await webextKV().set('outbox', [])
    expect(fake.state.storage.outbox).toEqual([])
  })

  it('watches a key changed by any page, until stopped', async () => {
    installWebExt()
    const kv = webextKV()
    const seen = []
    const stop = kv.watch('draft', (value) => seen.push(value))
    await kv.set('draft', { thought: 'a' })
    await kv.set('settings', { a: 1 })
    await kv.remove('draft')
    stop()
    await kv.set('draft', { thought: 'b' })
    expect(seen).toEqual([{ thought: 'a' }, undefined])
  })
})


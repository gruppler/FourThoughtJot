import { afterEach, describe, expect, it, vi } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { KEYS, getKV, resetKV } from 'src/persistence/index.js'

afterEach(async () => {
  vi.unstubAllEnvs()
  resetKV()
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase('jot')
    req.onsuccess = resolve
    req.onerror = () => reject(req.error)
  })
})

describe('KEYS', () => {
  it('names every persisted key', () => {
    expect(KEYS).toEqual({
      nodeUrl: 'session.nodeUrl',
      account: 'session.account',
      settings: 'settings',
      draft: 'draft',
      outbox: 'outbox',
      feedLastPage: 'feed.lastPage',
      popupPrefill: 'popup.prefill'
    })
    expect(Object.isFrozen(KEYS)).toBe(true)
  })
})

describe('getKV', () => {
  it('uses storage.local in bex mode', async () => {
    vi.stubEnv('MODE', 'bex')
    const fake = installWebExt()
    const kv = getKV()
    await kv.set(KEYS.draft, { text: 'hi' })
    expect(fake.state.storage.draft).toEqual({ text: 'hi' })
  })

  it('uses IndexedDB outside bex mode', async () => {
    vi.stubEnv('MODE', 'pwa')
    const fake = installWebExt()
    const kv = getKV()
    await kv.set(KEYS.draft, { text: 'hi' })
    expect(fake.storage.local.set).not.toHaveBeenCalled()
    await expect(kv.get(KEYS.draft)).resolves.toEqual({ text: 'hi' })
  })

  it('returns the same instance on a second call', () => {
    vi.stubEnv('MODE', 'bex')
    const first = getKV()
    vi.stubEnv('MODE', 'pwa')
    expect(getKV()).toBe(first)
  })

  it('picks again after resetKV', async () => {
    const fake = installWebExt()
    vi.stubEnv('MODE', 'bex')
    getKV()
    resetKV()
    vi.stubEnv('MODE', 'pwa')
    await getKV().set(KEYS.draft, 1)
    expect(fake.storage.local.set).not.toHaveBeenCalled()
  })
})

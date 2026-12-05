import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { KEYS, resetKV } from 'src/persistence/index.js'

let fake

beforeEach(() => {
  vi.stubEnv('MODE', 'bex')
  vi.resetModules()
  resetKV()
  fake = installWebExt()
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetKV()
})

const load = () => import('app/src-bex/background.js')

describe('background', () => {
  it('answers relay messages asynchronously', async () => {
    await load()
    expect(fake.runtime.onMessage.listeners).toHaveLength(1)
    const reply = await fake.runtime.sendMessage({ type: 'node.set', nodeUrl: 'nope://x' })
    expect(reply).toEqual({
      ok: false,
      error: { kind: 'validation', message: 'Must be a valid http:// or https:// address' }
    })
  })

  it('returns true from the listener for a known message', async () => {
    await load()
    const [listener] = fake.runtime.onMessage.listeners
    const sendResponse = vi.fn()
    expect(listener({ type: 'selection.get' }, {}, sendResponse)).toBe(true)
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({
      text: '', url: 'https://example.com/', title: 'Example'
    }))
  })

  it('leaves unknown messages unanswered', async () => {
    await load()
    const [listener] = fake.runtime.onMessage.listeners
    const sendResponse = vi.fn()
    expect(listener({ type: 'other' }, {}, sendResponse)).toBeUndefined()
    expect(sendResponse).not.toHaveBeenCalled()
  })

  it('registers the context menu on install', async () => {
    await load()
    await Promise.all(fake.runtime.onInstalled.dispatch({ reason: 'install' }))
    expect(fake.state.menus.map((m) => m.id)).toEqual(['jot-stake-selection'])
  })

  it('re-applies the origin rule on startup', async () => {
    fake.state.storage[KEYS.nodeUrl] = 'https://node.example'
    fake.state.permissions.origins.push('https://node.example/*')
    await load()
    await Promise.all(fake.runtime.onStartup.dispatch())
    expect(fake.state.dynamicRules[0].condition.requestDomains).toEqual(['node.example'])
  })

  it('handles context menu clicks', async () => {
    await load()
    await Promise.all(fake.contextMenus.onClicked.dispatch(
      { menuItemId: 'jot-stake-selection', selectionText: 'hi' },
      { url: 'https://a.example/', title: 'A' }
    ))
    expect(fake.state.storage[KEYS.popupPrefill]).toEqual({ text: 'hi', url: 'https://a.example/', title: 'A' })
  })

  it('uses chrome when browser is absent', async () => {
    delete globalThis.browser
    await load()
    expect(fake.runtime.onMessage.listeners).toHaveLength(1)
  })
})

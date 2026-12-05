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

  it('answers a server error when a handler rejects', async () => {
    await load()
    fake.declarativeNetRequest.getDynamicRules.mockRejectedValueOnce(new Error('rules unavailable'))
    const [listener] = fake.runtime.onMessage.listeners
    const sendResponse = vi.fn()
    expect(listener({ type: 'node.set', nodeUrl: 'https://node.example' }, {}, sendResponse)).toBe(true)
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({
      ok: false,
      error: { kind: 'server', status: 0, message: 'rules unavailable', data: null }
    }))
  })

  it('stringifies a non-error rejection', async () => {
    await load()
    fake.declarativeNetRequest.getDynamicRules.mockReturnValueOnce(Promise.reject('gone')) // eslint-disable-line prefer-promise-reject-errors
    const reply = await fake.runtime.sendMessage({ type: 'node.set', nodeUrl: 'https://node.example' })
    expect(reply).toEqual({ ok: false, error: { kind: 'server', status: 0, message: 'gone', data: null } })
  })

  it('installs the rule when host permission is added', async () => {
    fake.state.storage[KEYS.nodeUrl] = 'https://node.example'
    await load()
    fake.state.permissions.origins.push('https://node.example/*')
    await Promise.all(fake.permissions.onAdded.dispatch({ origins: ['https://node.example/*'] }))
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect(fake.state.dynamicRules[0].action.requestHeaders[0].value).toBe('https://node.example')
  })

  it('removes the rule when host permission is removed', async () => {
    fake.state.storage[KEYS.nodeUrl] = 'https://node.example'
    fake.state.dynamicRules = [{ id: 1 }]
    await load()
    await Promise.all(fake.permissions.onRemoved.dispatch({ origins: ['https://node.example/*'] }))
    expect(fake.state.dynamicRules).toEqual([])
  })

  it('uses chrome when browser is absent', async () => {
    delete globalThis.browser
    await load()
    expect(fake.runtime.onMessage.listeners).toHaveLength(1)
  })
})

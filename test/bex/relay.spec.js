import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { installWebExt } from '../fakes/webext.js'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { KEYS, resetKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { packFile } from 'src/services/rhizome/file-message.js'
import * as transport from 'src/services/rhizome/transport.js'
import { createRelay } from 'app/src-bex/relay.js'

let fake

beforeEach(() => {
  vi.stubEnv('MODE', 'bex')
  resetKV()
  fake = installWebExt()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  resetKV()
})

const grant = (origin = NODE) => fake.state.permissions.origins.push(origin + '/*')
const saveNode = (origin = NODE) => { fake.state.storage[KEYS.nodeUrl] = origin }

describe('rhizome message', () => {
  it('sends the node a packed file as one', async () => {
    saveNode()
    grant()
    let sent
    server.use(http.post(NODE + '/x', async ({ request }) => {
      sent = (await request.formData()).get('file')
      return HttpResponse.json({ ok: true }, { status: 201 })
    }))
    const file = await packFile(new File(['Hello'], 'notes.txt', { type: 'text/plain' }))
    expect(await createRelay(fake).handle({ type: 'rhizome', req: { method: 'POST', path: '/x', file } })).toEqual({ ok: true, res: { status: 201, data: { ok: true } } })
    expect([sent.name, await sent.text()]).toEqual(['notes.txt', 'Hello'])
  })

  it('answers permission when no node is saved', async () => {
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'GET', path: '/api/account' } })
    expect(reply).toEqual({
      ok: false,
      error: { kind: 'permission', status: 0, message: 'No home node set', data: null }
    })
  })

  it('answers permission when host access is missing', async () => {
    saveNode()
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'GET', path: '/api/account' } })
    expect(reply).toEqual({
      ok: false,
      error: { kind: 'permission', status: 0, message: `Grant access to ${NODE} in Options`, data: null }
    })
  })

  it('forwards the request to the saved node', async () => {
    saveNode()
    grant()
    rhizome.signIn('alice')
    const spy = vi.spyOn(transport, 'fetchTransport')
    const req = { method: 'GET', path: '/api/account', headers: { 'X-Test': '1' } }
    const reply = await createRelay(fake).handle({ type: 'rhizome', req })
    expect(spy).toHaveBeenCalledWith(NODE)
    expect(reply.ok).toBe(true)
    expect(reply.res.status).toBe(200)
    expect(reply.res.data.account.login_name).toBe('alice')
  })

  it('relays a pre-flight offline error with its unsent flag', async () => {
    saveNode()
    grant()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'POST', path: '/api/fourthought/stake', body: {} } })
    expect(reply).toEqual({
      ok: false,
      error: { kind: 'network', status: 0, message: 'offline', data: { unsent: true } }
    })
  })

  it('passes HTTP error statuses through as a response', async () => {
    saveNode()
    grant()
    server.use(http.post(NODE + '/api/fourthought/stake', () =>
      HttpResponse.json({ error: 'cross-origin operator requests are not allowed' }, { status: 403 })))
    const reply = await createRelay(fake).handle({
      type: 'rhizome',
      req: { method: 'POST', path: '/api/fourthought/stake', body: { thought: 'x' } }
    })
    expect(reply).toEqual({
      ok: true,
      res: { status: 403, data: { error: 'cross-origin operator requests are not allowed' } }
    })
  })

  it('serializes a thrown RhizomeError', async () => {
    saveNode()
    grant()
    server.use(http.get(NODE + '/api/account', () => HttpResponse.error()))
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'GET', path: '/api/account' } })
    expect(reply.ok).toBe(false)
    expect(reply.error).toEqual({ kind: 'network', status: 0, message: expect.any(String), data: null })
  })

  it('keeps the status and data of a thrown RhizomeError', async () => {
    saveNode()
    grant()
    vi.spyOn(transport, 'fetchTransport').mockReturnValue(async () => {
      throw new RhizomeError('server', { status: 502, data: { error: 'bad gateway' } })
    })
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'GET', path: '/x' } })
    expect(reply).toEqual({
      ok: false,
      error: { kind: 'server', status: 502, message: 'bad gateway', data: { error: 'bad gateway' } }
    })
  })

  it('turns any other thrown error into a server error', async () => {
    saveNode()
    grant()
    vi.spyOn(transport, 'fetchTransport').mockReturnValue(async () => { throw new TypeError('boom') })
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'GET', path: '/x' } })
    expect(reply).toEqual({ ok: false, error: { kind: 'server', status: 0, message: 'boom', data: null } })
  })

  it('stringifies a thrown non-error value', async () => {
    saveNode()
    grant()
    vi.spyOn(transport, 'fetchTransport').mockReturnValue(async () => { throw 'nope' }) // eslint-disable-line no-throw-literal
    const reply = await createRelay(fake).handle({ type: 'rhizome', req: { method: 'GET', path: '/x' } })
    expect(reply).toEqual({ ok: false, error: { kind: 'server', status: 0, message: 'nope', data: null } })
  })
})

describe('node.set message', () => {
  it('rejects an invalid URL without saving it', async () => {
    const reply = await createRelay(fake).handle({ type: 'node.set', nodeUrl: 'ftp://node.example' })
    expect(reply).toEqual({
      ok: false,
      error: { kind: 'validation', message: 'Must be a valid http:// or https:// address' }
    })
    expect(KEYS.nodeUrl in fake.state.storage).toBe(false)
    expect(fake.permissions.request).not.toHaveBeenCalled()
  })

  it('saves the normalized origin, checks permission and applies the rule', async () => {
    grant('https://node.example.com')
    const reply = await createRelay(fake).handle({ type: 'node.set', nodeUrl: ' Node.Example.com/some/path ' })
    expect(reply).toEqual({ ok: true, granted: true })
    expect(fake.state.storage[KEYS.nodeUrl]).toBe('https://node.example.com')
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: ['https://node.example.com/*'] })
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect(fake.state.dynamicRules[0].action.requestHeaders[0].value).toBe('https://node.example.com')
    expect(fake.state.dynamicRules[0].condition.initiatorDomains).toEqual(['fake-extension-id'])
  })

  it('limits the rule to the extension in Chromium even with a browser global', async () => {
    grant()
    expect(globalThis.browser).toBe(fake)
    await createRelay(fake).handle({ type: 'node.set', nodeUrl: NODE })
    expect(fake.state.dynamicRules[0].condition.initiatorDomains).toEqual(['fake-extension-id'])
  })

  it('leaves out initiatorDomains and tabIds in Firefox', async () => {
    fake.runtime.getURL.mockImplementation((path = '') => `moz-extension://fake-uuid/${path}`)
    grant()
    await createRelay(fake).handle({ type: 'node.set', nodeUrl: NODE })
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect('initiatorDomains' in fake.state.dynamicRules[0].condition).toBe(false)
    expect('tabIds' in fake.state.dynamicRules[0].condition).toBe(false)
  })

  it('saves the node and removes the rule when permission is missing', async () => {
    fake.state.dynamicRules = [{ id: 1 }]
    const reply = await createRelay(fake).handle({ type: 'node.set', nodeUrl: NODE })
    expect(reply).toEqual({ ok: true, granted: false })
    expect(fake.state.storage[KEYS.nodeUrl]).toBe(NODE)
    expect(fake.state.dynamicRules).toEqual([])
  })
})

describe('node.status message', () => {
  it('answers no node and not granted when none is saved', async () => {
    const reply = await createRelay(fake).handle({ type: 'node.status' })
    expect(reply).toEqual({ nodeUrl: null, granted: false })
    expect(fake.permissions.contains).not.toHaveBeenCalled()
  })

  it('answers the saved node without host access', async () => {
    saveNode()
    const reply = await createRelay(fake).handle({ type: 'node.status' })
    expect(reply).toEqual({ nodeUrl: NODE, granted: false })
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
  })

  it('answers the saved node with host access', async () => {
    saveNode()
    grant()
    const reply = await createRelay(fake).handle({ type: 'node.status' })
    expect(reply).toEqual({ nodeUrl: NODE, granted: true })
  })
})

describe('host permission', () => {
  it('is never requested by any relay path', async () => {
    saveNode()
    const relay = createRelay(fake)
    await relay.handle({ type: 'rhizome', req: { method: 'GET', path: '/api/account' } })
    await relay.handle({ type: 'node.status' })
    await relay.handle({ type: 'node.set', nodeUrl: NODE })
    await relay.handle({ type: 'node.set', nodeUrl: 'ftp://x' })
    await relay.handle({ type: 'selection.get' })
    await relay.onInstalled()
    await relay.onStartup()
    await relay.reapplyRule()
    await relay.onClicked({ menuItemId: 'jot-stake-selection', selectionText: 'x' }, {})
    expect(fake.permissions.request).not.toHaveBeenCalled()
  })
})

describe('rule serialization', () => {
  it('ends with one rule for the new node when onAdded and node.set overlap', async () => {
    saveNode('https://old.example')
    grant('https://old.example')
    const relay = createRelay(fake)
    await relay.reapplyRule()
    grant('https://new.example')
    fake.declarativeNetRequest.getDynamicRules.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve(structuredClone(fake.state.dynamicRules)), 5)
    }))
    const [, reply] = await Promise.all([
      relay.reapplyRule(),
      relay.handle({ type: 'node.set', nodeUrl: 'https://new.example' })
    ])
    expect(reply).toEqual({ ok: true, granted: true })
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect(fake.state.dynamicRules[0].action.requestHeaders[0].value).toBe('https://new.example')
  })

  it('runs each rule update only after the previous one settles', async () => {
    saveNode()
    grant()
    const relay = createRelay(fake)
    let release
    fake.declarativeNetRequest.getDynamicRules.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve([]) }))
    const first = relay.reapplyRule()
    const second = relay.handle({ type: 'node.set', nodeUrl: NODE })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.declarativeNetRequest.getDynamicRules).toHaveBeenCalledTimes(1)
    release()
    await expect(second).resolves.toEqual({ ok: true, granted: true })
    await first
    expect(fake.declarativeNetRequest.getDynamicRules).toHaveBeenCalledTimes(2)
  })

  it('runs the next step after a failed one, and the failure reaches its caller', async () => {
    saveNode()
    grant()
    const relay = createRelay(fake)
    fake.declarativeNetRequest.getDynamicRules.mockRejectedValueOnce(new Error('rules unavailable'))
    const failed = relay.reapplyRule()
    const next = relay.handle({ type: 'node.set', nodeUrl: NODE })
    await expect(failed).rejects.toThrow('rules unavailable')
    await expect(next).resolves.toEqual({ ok: true, granted: true })
    expect(fake.state.dynamicRules).toHaveLength(1)
  })
})

describe('reapplyRule', () => {
  it('installs the rule once permission for the saved node is granted', async () => {
    saveNode()
    const relay = createRelay(fake)
    await relay.reapplyRule()
    expect(fake.state.dynamicRules).toEqual([])
    grant()
    await relay.reapplyRule()
    expect(fake.state.dynamicRules[0].action.requestHeaders[0].value).toBe(NODE)
  })
})

describe('selection.get message', () => {
  it('reads the selection from the active tab', async () => {
    fake.state.scriptResult = 'Selected words'
    const reply = await createRelay(fake).handle({ type: 'selection.get' })
    expect(reply).toEqual({ text: 'Selected words', url: 'https://example.com/', title: 'Example' })
    expect(fake.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true })
    const [{ target, func }] = fake.scripting.executeScript.mock.calls[0]
    expect(target).toEqual({ tabId: 1 })
    vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'in page' })
    expect(func()).toBe('in page')
  })

  it('answers empty strings for missing script results and tab fields', async () => {
    fake.state.tabs = [{ id: 4, active: true }]
    fake.scripting.executeScript.mockResolvedValueOnce([])
    await expect(createRelay(fake).handle({ type: 'selection.get' })).resolves.toEqual({ text: '', url: '', title: '' })
    fake.scripting.executeScript.mockResolvedValueOnce(undefined)
    await expect(createRelay(fake).handle({ type: 'selection.get' })).resolves.toEqual({ text: '', url: '', title: '' })
  })

  it('keeps the tab URL and title when the script cannot run', async () => {
    fake.state.tabs = [{ id: 2, active: true, url: 'chrome://settings', title: 'Settings' }]
    fake.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'))
    const reply = await createRelay(fake).handle({ type: 'selection.get' })
    expect(reply).toEqual({ text: '', url: 'chrome://settings', title: 'Settings' })
  })

  it('answers empty strings with no active tab', async () => {
    fake.state.tabs = []
    const reply = await createRelay(fake).handle({ type: 'selection.get' })
    expect(reply).toEqual({ text: '', url: '', title: '' })
    expect(fake.scripting.executeScript).not.toHaveBeenCalled()
  })

  it('answers empty strings when the tab query fails', async () => {
    fake.tabs.query.mockRejectedValueOnce(new Error('no window'))
    const reply = await createRelay(fake).handle({ type: 'selection.get' })
    expect(reply).toEqual({ text: '', url: '', title: '' })
  })
})

describe('unknown messages', () => {
  it('returns undefined', () => {
    const relay = createRelay(fake)
    expect(relay.handle({ type: 'nope' })).toBeUndefined()
    expect(relay.handle(undefined)).toBeUndefined()
    expect(relay.handle(null)).toBeUndefined()
  })
})

describe('onInstalled', () => {
  it('registers the context menu after clearing old items', async () => {
    fake.state.menus = [{ id: 'jot-stake-selection' }]
    await createRelay(fake).onInstalled()
    expect(fake.contextMenus.removeAll).toHaveBeenCalled()
    expect(fake.contextMenus.removeAll.mock.invocationCallOrder[0])
      .toBeLessThan(fake.contextMenus.create.mock.invocationCallOrder[0])
    expect(fake.state.menus).toEqual([
      { id: 'jot-stake-selection', title: 'Stake selection in Jot', contexts: ['selection'] }
    ])
  })

  it('re-applies the rule for a saved, granted node', async () => {
    saveNode()
    grant()
    await createRelay(fake).onInstalled()
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect(fake.state.dynamicRules[0].condition.requestDomains).toEqual(['node.test'])
  })
})

describe('onStartup', () => {
  it('re-applies the rule for a saved, granted node', async () => {
    saveNode()
    grant()
    fake.state.dynamicRules = [{ id: 9 }]
    await createRelay(fake).onStartup()
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect(fake.state.dynamicRules[0].id).toBe(1)
    expect(fake.state.dynamicRules[0].action.requestHeaders[0].value).toBe(NODE)
  })

  it('removes the rule when the node lacks permission', async () => {
    saveNode()
    fake.state.dynamicRules = [{ id: 1 }]
    await createRelay(fake).onStartup()
    expect(fake.state.dynamicRules).toEqual([])
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
  })

  it('removes the rule when no node is saved', async () => {
    fake.state.dynamicRules = [{ id: 1 }]
    await createRelay(fake).onStartup()
    expect(fake.state.dynamicRules).toEqual([])
    expect(fake.permissions.contains).not.toHaveBeenCalled()
  })
})

describe('onClicked', () => {
  it('stores the selection as popup prefill and opens the popup', async () => {
    await createRelay(fake).onClicked(
      { menuItemId: 'jot-stake-selection', selectionText: 'A claim' },
      { url: 'https://page.example/a', title: 'Page' }
    )
    expect(fake.state.storage[KEYS.popupPrefill]).toEqual({
      text: 'A claim', url: 'https://page.example/a', title: 'Page'
    })
    expect(fake.action.openPopup).toHaveBeenCalled()
  })

  it('stores empty strings for missing fields and no tab', async () => {
    await createRelay(fake).onClicked({ menuItemId: 'jot-stake-selection' })
    expect(fake.state.storage[KEYS.popupPrefill]).toEqual({ text: '', url: '', title: '' })
  })

  it('opens the popup before the prefill write resolves', async () => {
    let finish
    fake.storage.local.set.mockImplementationOnce((items) => new Promise((resolve) => {
      finish = () => { Object.assign(fake.state.storage, items); resolve() }
    }))
    const done = createRelay(fake).onClicked({ menuItemId: 'jot-stake-selection', selectionText: 'x' }, {})
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    expect(fake.action.openPopup).toHaveBeenCalledTimes(1)
    expect(KEYS.popupPrefill in fake.state.storage).toBe(false)
    finish()
    await done
    expect(fake.state.storage[KEYS.popupPrefill]).toEqual({ text: 'x', url: '', title: '' })
  })

  it('keeps the prefill when openPopup rejects', async () => {
    fake.action.openPopup.mockRejectedValueOnce(new Error('openPopup requires a user gesture'))
    await expect(createRelay(fake).onClicked({ menuItemId: 'jot-stake-selection', selectionText: 'x' }, {}))
      .resolves.toBeUndefined()
    expect(fake.state.storage[KEYS.popupPrefill]).toEqual({ text: 'x', url: '', title: '' })
  })

  it('rejects with the storage error and leaves no unhandled openPopup rejection', async () => {
    fake.storage.local.set.mockRejectedValueOnce(new Error('quota exceeded'))
    // A plain function: vi.fn tracks settled results, which handles the rejection itself.
    fake.action.openPopup = () => Promise.reject(new Error('openPopup requires a user gesture'))
    const unhandled = []
    const record = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', record)
    try {
      await expect(createRelay(fake).onClicked({ menuItemId: 'jot-stake-selection', selectionText: 'x' }, {}))
        .rejects.toThrow('quota exceeded')
      await new Promise((resolve) => setTimeout(resolve, 10))
    } finally {
      process.off('unhandledRejection', record)
    }
    expect(unhandled).toEqual([])
  })

  it('keeps the prefill when openPopup throws or is missing', async () => {
    fake.action.openPopup.mockImplementationOnce(() => { throw new Error('not a function') })
    await createRelay(fake).onClicked({ menuItemId: 'jot-stake-selection', selectionText: 'a' }, {})
    expect(fake.state.storage[KEYS.popupPrefill].text).toBe('a')
    fake.action.openPopup.mockReturnValueOnce(undefined)
    await createRelay(fake).onClicked({ menuItemId: 'jot-stake-selection', selectionText: 'b' }, {})
    expect(fake.state.storage[KEYS.popupPrefill].text).toBe('b')
  })

  it('ignores other menu items', async () => {
    await createRelay(fake).onClicked({ menuItemId: 'other', selectionText: 'x' }, {})
    expect(KEYS.popupPrefill in fake.state.storage).toBe(false)
    expect(fake.action.openPopup).not.toHaveBeenCalled()
  })
})

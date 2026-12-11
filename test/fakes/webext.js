import { vi } from 'vitest'

const clone = (value) => (value === undefined ? undefined : structuredClone(value))

function createEvent () {
  const listeners = []
  return {
    listeners,
    addListener: vi.fn((fn) => { listeners.push(fn) }),
    removeListener: vi.fn((fn) => {
      const i = listeners.indexOf(fn)
      if (i >= 0) listeners.splice(i, 1)
    }),
    hasListener: vi.fn((fn) => listeners.includes(fn)),
    /** Calls every listener with `args` and returns their return values. */
    dispatch: (...args) => listeners.map((fn) => fn(...args))
  }
}

function pick (store, keys) {
  if (keys === null || keys === undefined) return clone(store)
  if (typeof keys === 'string') keys = [keys]
  if (Array.isArray(keys)) {
    const out = {}
    for (const k of keys) if (k in store) out[k] = clone(store[k])
    return out
  }
  const out = {}
  for (const [k, fallback] of Object.entries(keys)) out[k] = k in store ? clone(store[k]) : fallback
  return out
}

/**
 * Installs an in-memory fake of the WebExtension API as both `globalThis.chrome`
 * and `globalThis.browser`. Every method is a `vi.fn`; methods return promises
 * (MV3 style). In-memory state lives on `fake.state`:
 *   - `storage`: the `storage.local` contents
 *   - `permissions`: `{ origins: string[], permissions: string[] }` currently granted
 *   - `grantOnRequest`: whether `permissions.request` grants (default true)
 *   - `dynamicRules`: declarativeNetRequest dynamic rules
 *   - `menus`: created context menu items
 *   - `tabs`: open tabs (`tabs.create` appends)
 *   - `scriptResult`: the `result` each `scripting.executeScript` frame returns
 *   - `sendMessageResponse`: value `runtime.sendMessage` resolves with when
 *     listeners exist but none responds
 *
 * `storage.local.set`, `remove` and `clear` dispatch `storage.onChanged` with
 * `(changes, 'local')`, where `changes` maps each key written or removed to
 * `{ oldValue, newValue }`; nothing is dispatched when no key changed.
 *
 * `runtime.sendMessage` dispatches to `runtime.onMessage` listeners and resolves
 * with the first listener's response (a returned promise, or a `sendResponse` call).
 * Like browsers, it rejects when there is no listener, and when a listener's
 * returned promise rejects.
 *
 * @returns {object} the fake, with a `state` property and an `uninstall()` method
 */
export function installWebExt () {
  const state = {
    storage: {},
    permissions: { origins: [], permissions: [] },
    grantOnRequest: true,
    dynamicRules: [],
    menus: [],
    tabs: [{ id: 1, active: true, url: 'https://example.com/', title: 'Example' }],
    scriptResult: undefined,
    sendMessageResponse: undefined
  }

  const onMessage = createEvent()
  const onStorageChanged = createEvent()
  const changed = (changes) => {
    if (Object.keys(changes).length) onStorageChanged.dispatch(changes, 'local')
  }
  // Like browsers, removing a key that is not stored reports no change.
  const removeKeys = (keys) => {
    const changes = {}
    for (const k of keys) {
      if (!(k in state.storage)) continue
      changes[k] = { oldValue: state.storage[k] }
      delete state.storage[k]
    }
    changed(changes)
  }
  const fake = {
    state,
    runtime: {
      id: 'fake-extension-id',
      lastError: undefined,
      getURL: vi.fn((path = '') => `chrome-extension://fake-extension-id/${String(path).replace(/^\//, '')}`),
      sendMessage: vi.fn((message) => new Promise((resolve, reject) => {
        if (!onMessage.listeners.length) {
          reject(new Error('Could not establish connection. Receiving end does not exist.'))
          return
        }
        const sender = { id: 'fake-extension-id' }
        let responded = false
        const sendResponse = (value) => {
          if (!responded) { responded = true; resolve(value) }
        }
        for (const fn of onMessage.listeners) {
          const result = fn(message, sender, sendResponse)
          if (result && typeof result.then === 'function') {
            result.then(sendResponse, reject)
            return
          }
          if (result === true || responded) return
        }
        resolve(state.sendMessageResponse)
      })),
      onMessage,
      onInstalled: createEvent(),
      onStartup: createEvent(),
      openOptionsPage: vi.fn(async () => {})
    },
    storage: {
      local: {
        get: vi.fn(async (keys) => pick(state.storage, keys)),
        set: vi.fn(async (items) => {
          const changes = {}
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: state.storage[k], newValue: clone(v) }
            state.storage[k] = clone(v)
          }
          changed(changes)
        }),
        remove: vi.fn(async (keys) => removeKeys([].concat(keys))),
        clear: vi.fn(async () => removeKeys(Object.keys(state.storage)))
      },
      onChanged: onStorageChanged
    },
    permissions: {
      contains: vi.fn(async ({ origins = [], permissions = [] } = {}) =>
        origins.every((o) => state.permissions.origins.includes(o)) &&
        permissions.every((p) => state.permissions.permissions.includes(p))),
      request: vi.fn(async ({ origins = [], permissions = [] } = {}) => {
        if (!state.grantOnRequest) return false
        for (const o of origins) if (!state.permissions.origins.includes(o)) state.permissions.origins.push(o)
        for (const p of permissions) if (!state.permissions.permissions.includes(p)) state.permissions.permissions.push(p)
        return true
      }),
      remove: vi.fn(async ({ origins = [], permissions = [] } = {}) => {
        state.permissions.origins = state.permissions.origins.filter((o) => !origins.includes(o))
        state.permissions.permissions = state.permissions.permissions.filter((p) => !permissions.includes(p))
        return true
      }),
      onAdded: createEvent(),
      onRemoved: createEvent()
    },
    declarativeNetRequest: {
      getDynamicRules: vi.fn(async () => clone(state.dynamicRules)),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] } = {}) => {
        state.dynamicRules = state.dynamicRules.filter((r) => !removeRuleIds.includes(r.id))
        for (const rule of addRules) {
          if (state.dynamicRules.some((r) => r.id === rule.id)) throw new Error(`Rule with id ${rule.id} already exists`)
          state.dynamicRules.push(clone(rule))
        }
      })
    },
    contextMenus: {
      create: vi.fn((props, callback) => {
        state.menus.push(clone(props))
        if (callback) callback()
        return props.id
      }),
      removeAll: vi.fn(async () => { state.menus.length = 0 }),
      onClicked: createEvent()
    },
    action: {
      openPopup: vi.fn(async () => {})
    },
    scripting: {
      executeScript: vi.fn(async ({ target } = {}) => [
        { frameId: 0, documentId: 'doc-1', result: clone(state.scriptResult), tabId: target && target.tabId }
      ])
    },
    tabs: {
      query: vi.fn(async (query = {}) => clone(state.tabs.filter((t) =>
        Object.entries(query).every(([k, v]) => k === 'currentWindow' || t[k] === v)))),
      create: vi.fn(async (props = {}) => {
        const tab = { id: state.tabs.length + 1, active: props.active !== false, ...props }
        state.tabs.push(tab)
        return clone(tab)
      })
    },
    uninstall () {
      if (globalThis.chrome === fake) delete globalThis.chrome
      if (globalThis.browser === fake) delete globalThis.browser
    }
  }

  globalThis.chrome = fake
  globalThis.browser = fake
  return fake
}

/** Removes any installed fake from `globalThis.chrome` and `globalThis.browser`. */
export function uninstallWebExt () {
  delete globalThis.chrome
  delete globalThis.browser
}

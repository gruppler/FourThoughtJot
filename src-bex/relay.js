import { KEYS, getKV } from '../src/persistence/index.js'
import { RhizomeError } from '../src/services/rhizome/errors.js'
import { fetchTransport } from '../src/services/rhizome/transport.js'
import { unpackFile } from '../src/services/rhizome/file-message.js'
import { normalizeNodeUrl } from '../src/services/rhizome/node-url.js'
import { isFirefox } from '../src/services/rhizome/node-permission.js'
import { applyOriginRule, hasNodePermission } from './origin-rule.js'

const MENU_ID = 'jot-stake-selection'

const permissionError = (message) => ({ ok: false, error: { kind: 'permission', status: 0, message, data: null } })

function serialize (err) {
  if (err instanceof RhizomeError) {
    return { kind: err.kind, status: err.status, message: err.message, data: err.data }
  }
  return { kind: 'server', status: 0, message: err?.message ?? String(err), data: null }
}

/**
 * The extension background's logic. `handle(message)` answers a runtime
 * message with a promise of its reply, or returns undefined for a message it
 * does not know. The other members are the browser event handlers;
 * `reapplyRule` also serves `permissions.onAdded` and `onRemoved`.
 *
 * Host permission is only ever checked here, never requested: a request needs
 * a live user gesture, which a message from an extension page does not carry.
 *
 * @param {object} api the WebExtension API (`browser` or `chrome`)
 */
export function createRelay (api) {
  // Chromium limits the rule to the extension's own requests. Recent Chromium
  // also defines a `browser` global, so the browser is told apart by the
  // extension URL scheme.
  const ruleOptions = () => (isFirefox(api) ? {} : { extensionId: api.runtime.id })

  // Rule updates read then write the dynamic rules, so they run one at a time.
  // Each step starts after the previous one settles, whether or not it failed.
  let ruleQueue = Promise.resolve()
  function queueRuleStep (step) {
    const run = ruleQueue.catch(() => {}).then(step)
    ruleQueue = run
    return run
  }

  async function rhizome (req) {
    const node = await getKV().get(KEYS.nodeUrl)
    if (!node) return permissionError('No home node set')
    if (!(await hasNodePermission(api, node))) return permissionError(`Grant access to ${node} in Options`)
    try {
      return { ok: true, res: await fetchTransport(node)(req.file ? { ...req, file: unpackFile(req.file) } : req) }
    } catch (err) {
      return { ok: false, error: serialize(err) }
    }
  }

  async function setNode (nodeUrl) {
    const origin = normalizeNodeUrl(nodeUrl)
    if (!origin) {
      return { ok: false, error: { kind: 'validation', message: 'Must be a valid http:// or https:// address' } }
    }
    await getKV().set(KEYS.nodeUrl, origin)
    return queueRuleStep(async () => {
      const granted = await hasNodePermission(api, origin)
      await applyOriginRule(api, granted ? origin : null, ruleOptions())
      return { ok: true, granted }
    })
  }

  async function nodeStatus () {
    const nodeUrl = (await getKV().get(KEYS.nodeUrl)) ?? null
    const granted = nodeUrl ? await hasNodePermission(api, nodeUrl) : false
    return { nodeUrl, granted }
  }

  async function getSelection () {
    let tab
    try {
      [tab] = await api.tabs.query({ active: true, currentWindow: true })
      if (tab) {
        const results = await api.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => window.getSelection().toString()
        })
        return { text: results?.[0]?.result ?? '', url: tab.url ?? '', title: tab.title ?? '' }
      }
    } catch {}
    return { text: '', url: tab?.url ?? '', title: tab?.title ?? '' }
  }

  function reapplyRule () {
    return queueRuleStep(async () => {
      const node = await getKV().get(KEYS.nodeUrl)
      const granted = Boolean(node) && await hasNodePermission(api, node)
      await applyOriginRule(api, granted ? node : null, ruleOptions())
    })
  }

  return {
    handle (message) {
      switch (message?.type) {
        case 'rhizome': return rhizome(message.req)
        case 'node.set': return setNode(message.nodeUrl)
        case 'node.status': return nodeStatus()
        case 'selection.get': return getSelection()
        default: return undefined
      }
    },

    async onInstalled () {
      await api.contextMenus.removeAll()
      api.contextMenus.create({ id: MENU_ID, title: 'Stake selection in Jot', contexts: ['selection'] })
      await reapplyRule()
    },

    onStartup: reapplyRule,

    reapplyRule,

    async onClicked (info, tab) {
      if (info.menuItemId !== MENU_ID) return
      const saved = getKV().set(KEYS.popupPrefill, {
        text: info.selectionText ?? '',
        url: tab?.url ?? '',
        title: tab?.title ?? ''
      })
      // openPopup needs a live user gesture in Firefox, so it runs before any await;
      // the popup still reads the prefill when opened manually.
      let opened
      try {
        opened = api.action.openPopup()?.catch(() => {})
      } catch {}
      await saved
      await opened
    }
  }
}

import { nodeHostPattern } from '../src/services/rhizome/node-permission.js'

const RULE_ID = 1

/**
 * The declarativeNetRequest rule that sets `Origin` to `nodeOrigin` on the
 * extension's requests to that node. `urlFilter` anchors it on the full
 * origin, port included, so other ports and subdomains of the host never
 * match. With `extensionId` (Chromium), `initiatorDomains` limits it to
 * requests the extension itself makes. Firefox has no `initiatorDomains` and
 * accepts `tabIds` only in session rules, so there the rule matches requests
 * to the node origin from any initiator, gated by the extension's host
 * permission.
 *
 * @param {string} nodeOrigin
 * @param {{ extensionId?: string }} [options]
 */
export function buildOriginRule (nodeOrigin, { extensionId } = {}) {
  const condition = {
    requestDomains: [new URL(nodeOrigin).hostname],
    urlFilter: '|' + nodeOrigin + '/',
    resourceTypes: ['xmlhttprequest', 'other']
  }
  if (extensionId) condition.initiatorDomains = [extensionId]
  return {
    id: RULE_ID,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'origin', operation: 'set', value: nodeOrigin }]
    },
    condition
  }
}

/**
 * Removes every dynamic rule, then adds the rule for `nodeOrigin` unless it is null.
 * Rule id 1 is always among the removed ids, so the add cannot collide with
 * a rule the read missed.
 *
 * @param {object} api the WebExtension API
 * @param {string | null} nodeOrigin
 * @param {{ extensionId?: string }} [options]
 */
export async function applyOriginRule (api, nodeOrigin, options) {
  const existing = await api.declarativeNetRequest.getDynamicRules()
  await api.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [...new Set([RULE_ID, ...existing.map((rule) => rule.id)])],
    addRules: nodeOrigin ? [buildOriginRule(nodeOrigin, options)] : []
  })
}

/** Whether host access to the node at `nodeOrigin` is granted (see `nodeHostPattern`). */
export function hasNodePermission (api, nodeOrigin) {
  return api.permissions.contains({ origins: [nodeHostPattern(nodeOrigin, api)] })
}

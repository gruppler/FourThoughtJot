const RULE_ID = 1

const hostPattern = (origin) => origin + '/*'

/**
 * The declarativeNetRequest rule that sets `Origin` to `nodeOrigin` on the
 * extension's requests to that node's host. `initiatorDomains` limits it to
 * requests from the extension itself; only Chromium needs it.
 *
 * @param {string} nodeOrigin
 * @param {{ extensionId?: string }} [options]
 */
export function buildOriginRule (nodeOrigin, { extensionId } = {}) {
  const condition = {
    requestDomains: [new URL(nodeOrigin).hostname],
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
 *
 * @param {object} api the WebExtension API
 * @param {string | null} nodeOrigin
 * @param {{ extensionId?: string }} [options]
 */
export async function applyOriginRule (api, nodeOrigin, options) {
  const existing = await api.declarativeNetRequest.getDynamicRules()
  await api.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    addRules: nodeOrigin ? [buildOriginRule(nodeOrigin, options)] : []
  })
}

/** Whether host access to `<nodeOrigin>/*` is granted. */
export function hasNodePermission (api, nodeOrigin) {
  return api.permissions.contains({ origins: [hostPattern(nodeOrigin)] })
}

/**
 * Asks for host access to `<nodeOrigin>/*`. Resolves false when the user
 * declines or the browser refuses, which it does outside a user gesture.
 */
export async function requestNodePermission (api, nodeOrigin) {
  try {
    return await api.permissions.request({ origins: [hostPattern(nodeOrigin)] })
  } catch {
    return false
  }
}

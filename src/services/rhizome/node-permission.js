/** Whether `api` is Firefox's WebExtension API, told apart by its extension URL scheme. */
export function isFirefox (api) {
  return api.runtime.getURL('').startsWith('moz-extension:')
}

/**
 * The host permission pattern for the node at `origin`: `<origin>/*` in
 * Chromium, `<scheme>://<hostname>/*` in Firefox. Firefox match patterns
 * cannot carry a port (bugs 1362809, 1468162).
 *
 * @param {string} origin
 * @param {object} api the WebExtension API (`browser` or `chrome`)
 * @returns {string}
 */
export function nodeHostPattern (origin, api) {
  const url = new URL(origin)
  return isFirefox(api) ? `${url.protocol}//${url.hostname}/*` : `${url.origin}/*`
}

/**
 * Asks for host access to the node at `origin` (see `nodeHostPattern`) and
 * resolves whether it was granted. Rejections propagate.
 *
 * Browsers grant this only during a live user gesture, so call it
 * synchronously from a user-gesture handler on an extension page, before any
 * `await`. Never call it from the background: a `runtime.sendMessage` hop
 * drops the gesture.
 *
 * @param {object} api the WebExtension API (`browser` or `chrome`)
 * @param {string} origin
 * @returns {Promise<boolean>}
 */
export function requestNodePermission (api, origin) {
  return api.permissions.request({ origins: [nodeHostPattern(origin, api)] })
}

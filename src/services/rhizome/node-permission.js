/**
 * The host permission pattern for a node: `<scheme>://<hostname>/*`, without
 * the port. Firefox reports a pattern with a port as granted but does not
 * let the extension's requests through with it; a pattern without a port
 * covers every port in both browsers.
 *
 * @param {string} origin
 * @returns {string}
 */
export function nodeHostPattern (origin) {
  const url = new URL(origin)
  return `${url.protocol}//${url.hostname}/*`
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
  return api.permissions.request({ origins: [nodeHostPattern(origin)] })
}

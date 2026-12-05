/**
 * Asks for host access to `<origin>/*` and resolves whether it was granted.
 * Rejections propagate.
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
  return api.permissions.request({ origins: [origin + '/*'] })
}

import { RhizomeError } from './errors.js'

/**
 * Transport for extension pages: sends each request to the background as a
 * `{ type: 'rhizome', req }` message. Resolves the relayed `{ status, data }`,
 * rethrows a relayed error as a `RhizomeError`, and throws
 * `RhizomeError('network')` when the background cannot be reached.
 *
 * @param {object} api the WebExtension API (`browser` or `chrome`)
 */
export function relayTransport (api) {
  return async (req) => {
    let reply
    try {
      reply = await api.runtime.sendMessage({ type: 'rhizome', req })
    } catch (err) {
      throw new RhizomeError('network', { message: err?.message ?? String(err) })
    }
    if (!reply) throw new RhizomeError('network', { message: 'No reply from the extension background' })
    if (reply.ok) return reply.res
    const { kind, status, message, data } = reply.error
    throw new RhizomeError(kind, { status, message, data })
  }
}

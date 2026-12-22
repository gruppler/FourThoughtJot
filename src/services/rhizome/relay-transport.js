import { RhizomeError } from './errors.js'
import { packFile } from './file-message.js'

/**
 * Transport for extension pages: sends each request to the background as a
 * `{ type: 'rhizome', req }` message. Resolves the relayed `{ status, data }`,
 * rethrows a relayed error as a `RhizomeError`, and throws
 * `RhizomeError('network')` when the background cannot be reached. A `file`
 * goes packed, since messages carry only JSON.
 *
 * @param {object} api the WebExtension API (`browser` or `chrome`)
 */
export function relayTransport (api) {
  return async ({ file, ...req }) => {
    let reply
    try {
      if (file) req.file = await packFile(file)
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

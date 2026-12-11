export const KINDS = Object.freeze([
  'auth', 'csrf', 'origin', 'forbidden', 'validation',
  'notFound', 'rateLimited', 'network', 'permission', 'server'
])

/** `kind` is one of `KINDS`. */
export class RhizomeError extends Error {
  constructor (kind, { status = 0, message, data = null } = {}) {
    super(message ?? dataMessage(data) ?? `HTTP ${status}`)
    this.name = 'RhizomeError'
    this.kind = kind
    this.status = status
    this.data = data
  }
}

const text = (value) => typeof value === 'string' && value !== ''

/** The server's error text: `data.error`, then `data.message`, if either is a non-empty string. */
function dataMessage (data) {
  if (data === null || typeof data !== 'object') return null
  if (text(data.error)) return data.error
  if (text(data.message)) return data.message
  return null
}

/**
 * Maps an HTTP status to an error kind. Rhizome answers CSRF failures,
 * cross-origin operator rejections and missing access all with 403, so the
 * message separates them.
 */
export function classify (status, data) {
  switch (status) {
    case 401: return 'auth'
    case 403: {
      const message = dataMessage(data) ?? ''
      if (/csrf/i.test(message)) return 'csrf'
      if (/cross-origin/i.test(message)) return 'origin'
      return 'forbidden'
    }
    case 400: return 'validation'
    case 404: return 'notFound'
    case 429: return 'rateLimited'
    default: return 'server'
  }
}

import { RhizomeError } from './errors.js'

/**
 * Transport over `fetch` for a node at `base` (an origin without a trailing
 * slash). Resolves `{ status, data }` for every HTTP status and throws
 * `RhizomeError('network')` only when offline or when `fetch` rejects.
 */
export function fetchTransport (base) {
  return async ({ method, path, query, body, headers }) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new RhizomeError('network', { message: 'offline' })
    }

    const init = {
      method,
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers
      }
    }
    if (body !== undefined) init.body = JSON.stringify(body)

    let res
    try {
      res = await fetch(base + path + queryString(query), init)
    } catch (err) {
      throw new RhizomeError('network', { message: err.message })
    }

    return { status: res.status, data: parse(await res.text()) }
  }
}

function queryString (query = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== '') params.append(key, value)
  }
  const encoded = params.toString()
  return encoded ? '?' + encoded : ''
}

function parse (text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

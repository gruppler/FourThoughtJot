import { RhizomeError } from './errors.js'

/**
 * Transport over `fetch` for a node at `base` (an origin without a trailing
 * slash). Resolves `{ status, data }` for every HTTP status and throws
 * `RhizomeError('network')` only when offline or when `fetch` rejects. The
 * offline error is raised before any request and carries
 * `data: { unsent: true }`.
 */
export function fetchTransport (base) {
  return async ({ method, path, query, body, headers }) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new RhizomeError('network', { message: 'offline', data: { unsent: true } })
    }

    const h = new Headers(headers)
    const init = { method, credentials: 'include', headers: h }
    if (body !== undefined) {
      if (!h.has('content-type')) h.set('content-type', 'application/json')
      init.body = JSON.stringify(body)
    }

    let status, text
    try {
      const res = await fetch(base + path + queryString(query), init)
      status = res.status
      text = await res.text()
    } catch (err) {
      throw new RhizomeError('network', { message: err?.message ?? String(err) })
    }

    return { status, data: parse(text) }
  }
}

function queryString (query) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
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

import { RhizomeError } from './errors.js'

/**
 * Transport over `fetch` for a node at `base` (an origin without a trailing
 * slash). Resolves `{ status, data }` for every HTTP status and throws
 * `RhizomeError('network')` only when offline or when `fetch` rejects. The
 * offline error is raised before any request and carries
 * `data: { unsent: true }`. A `file` is sent as a form's `file` field, in
 * place of a `body`. A write begun as the page is left outlives it.
 */
export function fetchTransport (base) {
  return async ({ method, path, query, body, file, headers }) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new RhizomeError('network', { message: 'offline', data: { unsent: true } })
    }

    const h = new Headers(headers)
    const init = { method, credentials: 'include', headers: h }
    if (file) {
      // Its content type, with the form's boundary, is the browser's to set.
      init.body = new FormData()
      init.body.append('file', file, file.name)
    } else if (body !== undefined) {
      if (!h.has('content-type')) h.set('content-type', 'application/json')
      init.body = JSON.stringify(body)
      // Browsers refuse a larger one that is to outlive its page.
      if (globalThis.document?.visibilityState === 'hidden' && init.body.length < 10_000) init.keepalive = true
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

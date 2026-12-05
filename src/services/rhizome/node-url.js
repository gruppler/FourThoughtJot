const SCHEMES = new Set(['http:', 'https:'])

/**
 * Normalizes a user-typed home node address to its origin, lowercased.
 * Input without `://` is taken as HTTPS. Returns null for empty or
 * unparsable input, a scheme other than http/https, or an empty host.
 */
export function normalizeNodeUrl (input) {
  const text = String(input ?? '').trim()
  if (!text) return null
  let url
  try {
    url = new URL(text.includes('://') ? text : 'https://' + text)
  } catch {
    return null
  }
  if (!SCHEMES.has(url.protocol) || !url.hostname) return null
  return url.origin.toLowerCase()
}

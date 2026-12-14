/**
 * Links that open a thought for someone else, as Rhizome's Share builds them:
 * through a node's browser app (`/fourthought?node=&thought=`), or through
 * this Jot (`/t/<id>`, `?peer=` for a peer's thought). Private thoughts and
 * thoughts without a portable id have no link.
 */

const STAKE_PREFIX = /^fourthought:stake:/

/** The thought's portable id and the node it lives on, or null when it cannot be shared. */
export function shareTarget (entry, ownNodeId) {
  if (!entry || entry.tier === 'private') return null
  const thought = entry.stake_id || (entry.remote ? entry.id : null)
  const node = entry.remote ? entry.peer_id : ownNodeId
  if (!thought || !node) return null
  return { node, thought: String(thought).replace(STAKE_PREFIX, '') }
}

const LOOPBACK = (host) =>
  host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) ||
  ['0.0.0.0', '[::]', '[::1]'].includes(host) || /^\[::ffff:(7f[0-9a-f]{2}:|0:0\])/.test(host)

/**
 * The origin of a node's advertised browser app, or null when it has none a
 * recipient could open (not http(s), with credentials, or a loopback host).
 */
export function appOrigin (appUrl) {
  let url
  try { url = new URL(appUrl) } catch { return null }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
  return LOOPBACK(url.hostname.toLowerCase().replace(/\.$/, '')) ? null : url.origin
}

/** The thought in a node's Rhizome app, or null when that node has no app to open. */
export function rhizomeLink (appUrl, target) {
  const origin = appOrigin(appUrl)
  if (!origin || !target) return null
  const url = new URL('/fourthought', origin)
  url.searchParams.set('node', target.node)
  url.searchParams.set('thought', target.thought)
  return url.href
}

/** The thought's thread in the Jot at `origin`, as the app links it. */
export function jotLink (origin, entry) {
  const url = new URL(`/t/${encodeURIComponent(entry.id)}`, origin)
  if (entry.remote) url.searchParams.set('peer', entry.peer_id)
  return url.href
}

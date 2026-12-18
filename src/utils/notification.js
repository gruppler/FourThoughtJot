const LABELS = { vote: 'a vote', reply: 'a reply', either: 'feedback' }

/** Notifications only administrators get: a node asking to connect, live feed pages turned away. */
export const ADMIN_EVENTS = new Set(['connection', 'listeners'])

/** What the notification `item` asks for, as Rhizome words it: a vote, a reply or feedback. */
export const requestedLabel = (item) => LABELS[item?.action] ?? LABELS.either

/**
 * The Jot route of `item`: the admin page it concerns for an administrator's, else its thought, through `?peer=` when its node is one
 * of `peerIds` (this node's own thoughts need none), with `?feedback=` so the
 * thread can say what was asked.
 */
export function notificationRoute (item, peerIds = [], { feedback = true } = {}) {
  // An administrator's: the admin page it concerns, Network at the asking
  // node for a connection request, Node for listeners turned away.
  if (ADMIN_EVENTS.has(item?.event)) {
    const query = { notification: item.id }
    // The Node page scrolls to its live feed card.
    if (item.event !== 'connection') return { path: '/admin/node', query, hash: '#listeners' }
    if (item.sender?.node_id) query.request = item.sender.node_id
    return { path: '/admin/network', query }
  }
  const thought = item?.target?.thought
  if (!thought) return null
  const query = {}
  const node = item.target.node_id
  if (node && peerIds.includes(node)) query.peer = node
  if (feedback && item.direction !== 'out') query.feedback = item.id
  return { path: `/t/${encodeURIComponent(thought)}`, query }
}

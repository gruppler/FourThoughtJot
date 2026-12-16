const LABELS = { vote: 'a vote', reply: 'a reply', either: 'feedback' }

/** Notifications only administrators get: a node asking to connect, live feed pages turned away. */
export const ADMIN_EVENTS = new Set(['connection', 'listeners'])

/** What the notification `item` asks for, as Rhizome words it: a vote, a reply or feedback. */
export const requestedLabel = (item) => LABELS[item?.action] ?? LABELS.either

/**
 * The Jot route of `item`: the admin page for an administrator's, else its thought, through `?peer=` when its node is one
 * of `peerIds` (this node's own thoughts need none), with `?feedback=` so the
 * thread can say what was asked.
 */
export function notificationRoute (item, peerIds = [], { feedback = true } = {}) {
  // An administrator's: the node's administration, at the asking node.
  if (ADMIN_EVENTS.has(item?.event)) {
    const query = { notification: item.id }
    if (item.event === 'connection' && item.sender?.node_id) query.request = item.sender.node_id
    return { path: '/admin', query }
  }
  const thought = item?.target?.thought
  if (!thought) return null
  const query = {}
  const node = item.target.node_id
  if (node && peerIds.includes(node)) query.peer = node
  if (feedback && item.direction !== 'out') query.feedback = item.id
  return { path: `/t/${encodeURIComponent(thought)}`, query }
}

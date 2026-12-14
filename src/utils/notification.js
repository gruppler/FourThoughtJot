const LABELS = { vote: 'a vote', reply: 'a reply', either: 'feedback' }

/** What the notification `item` asks for, as Rhizome words it: a vote, a reply or feedback. */
export const requestedLabel = (item) => LABELS[item?.action] ?? LABELS.either

/**
 * The Jot route of `item`'s thought, through `?peer=` when its node is one
 * of `peerIds` (this node's own thoughts need none), with `?feedback=` so the
 * thread can say what was asked.
 */
export function notificationRoute (item, peerIds = [], { feedback = true } = {}) {
  const thought = item?.target?.thought
  if (!thought) return null
  const query = {}
  const node = item.target.node_id
  if (node && peerIds.includes(node)) query.peer = node
  if (feedback && item.direction !== 'out') query.feedback = item.id
  return { path: `/t/${encodeURIComponent(thought)}`, query }
}

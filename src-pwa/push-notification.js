/**
 * What a push from the node shows. The payload is Rhizome's: `{ id, event:
 * 'reply' | 'vote' | 'mention' | 'request', sender, thought, url }`. The
 * worker has no i18n, so the titles are the app's English wording.
 */
const TITLES = {
  reply: '{name} replied to your thought',
  vote: '{name} voted on your thought',
  mention: '{name} mentioned you',
  request: '{name} asked for your feedback'
}

/** `{ title, options }` for `showNotification`, or null for a payload that is not one of the node's. */
export function notificationFor (payload, scope = '/') {
  if (!payload || typeof payload !== 'object' || !TITLES[payload.event]) return null
  const name = String(payload.sender || '').trim() || 'Someone'
  const body = String(payload.thought || '').trim()
  // Only a path on this app opens: a payload cannot send the click elsewhere.
  const path = typeof payload.url === 'string' && payload.url.startsWith('/') && !payload.url.startsWith('//') ? payload.url : '/'
  return {
    title: TITLES[payload.event].replace('{name}', name),
    options: {
      body: body.length > 140 ? `${body.slice(0, 139)}…` : body,
      tag: payload.id ? `jot-${payload.id}` : undefined,
      icon: new URL('icons/icon-192x192.png', scope).href,
      badge: new URL('icons/favicon-96x96.png', scope).href,
      data: { url: new URL(path.slice(1), scope).href }
    }
  }
}

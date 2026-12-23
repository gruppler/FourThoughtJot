/*
 * The PWA service worker, built by Workbox InjectManifest: quasar.config.js
 * sets pwa.workboxMode to 'InjectManifest', and the build replaces
 * self.__WB_MANIFEST with the list of files to precache.
 */

import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkOnly } from 'workbox-strategies'
import { notificationFor } from './push-notification.js'
import { OUTBOX_SYNC_TAG } from '../src/services/background-sync.js'

clientsClaim()

// Routes match in registration order, so /api/ is claimed before the
// precache and the app shell can answer it. API responses are never cached.
registerRoute(({ url }) => url.pathname.startsWith('/api/'), new NetworkOnly())

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// The dev server serves index.html for every path itself.
if (process.env.PROD) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/ws\//, /^\/apps\//, /^\/\.well-known\//, /^\/extension\//, /^\/privacy\.html$/] })
  )
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

// The worker does not send the outbox itself: it asks each open window to
// flush, and the windows serialize sends through the `jot-outbox` Web Lock.
// A sync that fires with no window open sends nothing; the items go out the
// next time the app starts or comes back online.
self.addEventListener('sync', (event) => {
  if (event.tag !== OUTBOX_SYNC_TAG) return
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => clients.forEach((client) => client.postMessage({ type: 'outbox.flush' })))
  )
})

// A notification from the node (Web Push): its own wording, opening its thought when clicked.
self.addEventListener('push', (event) => {
  let payload = null
  try {
    payload = event.data?.json() ?? null
  } catch {
    payload = null
  }
  const shown = notificationFor(payload, self.registration.scope)
  if (!shown) return
  event.waitUntil(self.registration.showNotification(shown.title, shown.options))
})

// A click focuses an open Jot window on the thought, or opens one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url ?? self.registration.scope
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin)
    if (open) {
      await open.focus()
      return open.navigate(url).catch(() => self.clients.openWindow(url))
    }
    return self.clients.openWindow(url)
  })())
})


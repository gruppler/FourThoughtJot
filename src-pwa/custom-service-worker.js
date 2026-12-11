/*
 * The PWA service worker, built by Workbox InjectManifest: quasar.config.js
 * sets pwa.workboxMode to 'InjectManifest', and the build replaces
 * self.__WB_MANIFEST with the list of files to precache.
 */

import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkOnly } from 'workbox-strategies'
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
    new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/\.well-known\//] })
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

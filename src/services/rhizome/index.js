import { createClient } from './client.js'
import { fetchTransport } from './transport.js'
import { relayTransport } from './relay-transport.js'
import { useSessionStore } from 'src/stores/session.js'

let client

/**
 * The install's Rhizome client, created on first use and reused until
 * `resetRhizome()`. Extension pages relay through the background; every other
 * build talks to the page's own origin. CSRF and the session generation come
 * from the session store, looked up per call.
 *
 * @returns {ReturnType<typeof createClient>}
 */
export function useRhizome () {
  if (!client) {
    const transport = process.env.MODE === 'bex'
      ? relayTransport(globalThis.browser ?? globalThis.chrome)
      : fetchTransport(window.location.origin)
    client = createClient({
      transport,
      getCsrf: () => useSessionStore().csrfToken,
      getEpoch: () => useSessionStore().generation(),
      refreshCsrf: (epoch) => useSessionStore().refreshCsrf(epoch)
    })
  }
  return client
}

/** Forgets the client, so the next `useRhizome()` builds a new one. */
export function resetRhizome () {
  client = undefined
}

import { createClient, createRequester } from './client.js'
import { RhizomeError } from './errors.js'
import { fetchTransport } from './transport.js'
import { relayTransport } from './relay-transport.js'
import { useSessionStore } from 'src/stores/session.js'

let client

const options = () => ({
  transport: process.env.MODE === 'bex'
    ? relayTransport(globalThis.browser ?? globalThis.chrome)
    : fetchTransport(window.location.origin),
  getCsrf: () => useSessionStore().csrfToken,
  getEpoch: () => useSessionStore().generation(),
  refreshCsrf: (epoch) => useSessionStore().refreshCsrf(epoch)
})

/**
 * The install's Rhizome client, created on first use and reused until
 * `resetRhizome()`. Extension pages relay through the background; every other
 * build talks to the page's own origin. CSRF and the session generation come
 * from the session store, looked up per call.
 *
 * @returns {ReturnType<typeof createClient>}
 */
export function useRhizome () {
  if (!client) client = createClient(options())
  return client
}

/**
 * Requests (`{ get, post, put, del, upload }`) to another Rhizome app the
 * node's address serves under `prefix`, with the same session. Only the node
 * can say that session is over: an app's 401 has it asked, and rejects as
 * `forbidden`.
 */
export function useRequester (prefix) {
  const requests = createRequester({ ...options(), prefix })
  const checked = (send) => async (...args) => {
    try {
      return await send(...args)
    } catch (err) {
      if (err?.kind !== 'auth') throw err
      useSessionStore().revalidate()
      throw new RhizomeError('forbidden', { status: err.status, data: err.data })
    }
  }
  return Object.fromEntries(Object.entries(requests).map(([name, send]) => [name, checked(send)]))
}

/** Forgets the client, so the next `useRhizome()` builds a new one. */
export function resetRhizome () {
  client = undefined
}

/** The Background Sync tag the service worker answers by flushing the outbox. */
export const OUTBOX_SYNC_TAG = 'jot-outbox'

/**
 * Asks the service worker for a `jot-outbox` sync where Background Sync is
 * supported. Resolves whether the tag was registered; never rejects.
 */
export async function registerOutboxSync () {
  if (!('serviceWorker' in navigator) || !('SyncManager' in window)) return false
  try {
    const registration = await navigator.serviceWorker.ready
    await registration.sync.register(OUTBOX_SYNC_TAG)
    return true
  } catch {
    return false
  }
}

/**
 * Web Push in this browser: the service worker's push subscription, made
 * with the node's VAPID public key. Every function resolves without throwing
 * where push is missing, and `state()` says why it is off.
 */

/**
 * Why this browser did not subscribe: `reason` is 'dismissed' (the
 * permission prompt was closed, or the browser hid it) or 'service' (the
 * browser's push service refused, as in Chromium builds without one).
 */
export class PushError extends Error {
  constructor (reason, message) {
    super(message)
    this.name = 'PushError'
    this.reason = reason
  }
}

/** The bytes of a URL-safe base64 key, as `applicationServerKey` takes them. */
export function keyBytes (base64) {
  const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/')
  const raw = globalThis.atob(padded)
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

const sameKey = (subscription, key) => {
  const current = subscription?.options?.applicationServerKey
  if (!current || !key) return true
  const a = new Uint8Array(current)
  const b = keyBytes(key)
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** Whether this browser can take push notifications at all (a service worker, PushManager, Notification). */
export const pushSupported = () =>
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator &&
  typeof globalThis.PushManager !== 'undefined' && typeof globalThis.Notification !== 'undefined'

async function registration () {
  if (!pushSupported()) return null
  return (await navigator.serviceWorker.getRegistration()) ?? null
}

/** This browser's subscription, or null. */
export async function currentSubscription () {
  const reg = await registration()
  return reg ? reg.pushManager.getSubscription() : null
}

/**
 * Why push is off here, or 'on': 'unsupported' (no push, or no service
 * worker, as in the extension or a dev build), 'blocked' (the user refused
 * notifications), 'off' (not subscribed, or subscribed with another node's
 * key), 'on'.
 */
export async function pushState (publicKey) {
  const reg = await registration()
  if (!reg) return 'unsupported'
  if (globalThis.Notification.permission === 'denied') return 'blocked'
  const subscription = await reg.pushManager.getSubscription()
  return subscription && globalThis.Notification.permission === 'granted' && sameKey(subscription, publicKey) ? 'on' : 'off'
}

/**
 * Asks for permission and subscribes with `publicKey`, replacing a
 * subscription made with another key, then hands it to `save(json)`.
 * Resolves the new state.
 */
export async function enablePush (publicKey, save) {
  const reg = await registration()
  if (!reg) return 'unsupported'
  const permission = await globalThis.Notification.requestPermission()
  if (permission === 'denied') return 'blocked'
  if (permission !== 'granted') throw new PushError('dismissed', 'notification permission was not given')
  let subscription = await reg.pushManager.getSubscription()
  if (subscription && !sameKey(subscription, publicKey)) {
    await subscription.unsubscribe()
    subscription = null
  }
  try {
    subscription ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
  } catch (err) {
    throw new PushError('service', err?.message || String(err))
  }
  try {
    await save(subscription.toJSON())
  } catch (err) {
    await subscription.unsubscribe().catch(() => {})
    throw err
  }
  return 'on'
}

/** Unsubscribes this browser, telling the node first through `forget(endpoint)`. */
export async function disablePush (forget) {
  const subscription = await currentSubscription()
  if (!subscription) return 'off'
  await forget(subscription.endpoint).catch(() => {})
  await subscription.unsubscribe()
  return 'off'
}

import { reactive } from 'vue'

/** How often an open app asks for a new version. */
export const CHECK_MS = 60 * 60 * 1000
/** A version found this soon after the page loaded is taken at once: nothing is under way yet. */
export const FRESH_MS = 3000
/** How long an app in view goes untouched before it takes a new version by itself. */
export const IDLE_MS = 5 * 60 * 1000
/** How soon an idle app that could not take it (a stake under way) looks again. */
const RETRY_MS = 60 * 1000
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'input', 'wheel', 'scroll', 'touchmove']

/**
 * Moving the installed app to a new version without being in the way.
 *
 * A deploy ships a new service worker, which waits while the old one controls
 * any window. `watchForUpdates(registration)` (from the service worker's
 * registration) asks for a new version every `CHECK_MS` and each time the app
 * comes back into view. `offerUpdate()` (on a waiting worker) marks one ready
 * and, with automatic updates on, takes it at once while the app is out of
 * view and nothing would be lost; otherwise it waits for that, while
 * `state.ready` lets the layout offer Reload. An app in view takes it after
 * `IDLE_MS` untouched, where `setIdleCheck(fn)` says the page may reload.
 * Taking it tells the waiting worker to take over, then reloads.
 *
 * `setAutoUpdate(on)` follows the person's setting. Nothing is taken before
 * the first call, so a version found while the setting is still being read
 * waits for it. Off, only `applyUpdate()` takes one, or another window does.
 *
 * `checkForUpdate()` asks at once, for Settings' Check for updates;
 * `state.registered` says whether there is a service worker to ask.
 *
 * `holdUpdate(key, on)` marks work a reload would lose (a chat message being
 * typed); `setBusy(fn)` adds a check of the app's own (a stake under way).
 */
export const state = reactive({ ready: false, applying: false, registered: false })

let registration = null
let busy = () => false
let idleCheck = () => false
// The setting, or null until it is known.
let auto = null
let touchedAt = 0
let idleTimer = null
const holds = new Set()
let timer = null
let listening = false

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** Whether a reload now would lose something. */
export const isBusy = () => holds.size > 0 || Boolean(busy())

export function setBusy (fn) {
  busy = typeof fn === 'function' ? fn : () => false
}

/** `fn` says whether the page shown may reload while in view: false unless set. */
export function setIdleCheck (fn) {
  idleCheck = typeof fn === 'function' ? fn : () => false
}

/** Whether to take new versions without being asked. */
export function setAutoUpdate (on) {
  auto = Boolean(on)
  maybeApply({ fresh: isFresh() })
  watchIdle()
}

export function holdUpdate (key, on) {
  if (on) holds.add(key)
  else holds.delete(key)
  maybeApply()
}

const isFresh = () => typeof performance !== 'undefined' && performance.now() < FRESH_MS

const onActivity = () => { touchedAt = Date.now() }

/** While a version waits to be taken automatically, looks again once the app could be idle. */
function watchIdle () {
  clearTimeout(idleTimer)
  idleTimer = null
  if (!auto || !state.ready || state.applying) return
  const left = touchedAt + IDLE_MS - Date.now()
  idleTimer = setTimeout(() => {
    if (Date.now() - touchedAt >= IDLE_MS) maybeApply({ idle: Boolean(idleCheck()) })
    watchIdle()
  }, left > 0 ? left : RETRY_MS)
}

function check () {
  registration?.update?.().catch?.(() => {})
}

function onTakenElsewhere () {
  if (!state.ready || state.applying) return
  if (!isBusy()) {
    state.applying = true
    window.location.reload()
  }
}

function onVisibility () {
  if (hidden()) {
    maybeApply()
    return
  }
  // Coming back is not idling, however long it was away.
  onActivity()
  check()
}

export function watchForUpdates (reg) {
  registration = reg
  state.registered = true
  clearInterval(timer)
  timer = setInterval(check, CHECK_MS)
  if (!listening && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility)
    // Another window took the new version: this one's old files may be gone
    // from the cache, so it follows unless it has something to lose.
    navigator.serviceWorker?.addEventListener('controllerchange', onTakenElsewhere)
    listening = true
  }
}

/** A new version is waiting: take it now if that is safe, else when it becomes so. */
export function offerUpdate (reg) {
  if (reg) registration = reg
  if (!state.ready) {
    // Counted from here: what was touched before went unrecorded.
    onActivity()
    for (const type of ACTIVITY) window.addEventListener(type, onActivity, { capture: true, passive: true })
  }
  state.ready = true
  // A page that has just loaded has nothing to lose yet.
  maybeApply({ fresh: isFresh() })
  watchIdle()
}

function maybeApply ({ fresh = false, idle = false } = {}) {
  if (!auto || !state.ready || state.applying || isBusy()) return
  if (hidden() || fresh || idle) applyUpdate()
}

/**
 * Asks for a new version now: `'ready'` when one was already waiting,
 * `'found'` when one is now downloading or waiting (the layout then offers
 * Reload), `'current'` when there is none, and `'unsupported'` without a
 * service worker. Rejects when the request fails.
 */
export async function checkForUpdate () {
  if (state.ready) return 'ready'
  if (!registration) return 'unsupported'
  await registration.update()
  if (registration.waiting) {
    offerUpdate(registration)
    return 'found'
  }
  // Once it has installed, the registration's updated() hook offers it.
  return registration.installing ? 'found' : 'current'
}

/** Has the waiting worker take over, then reloads into the new version. */
export function applyUpdate () {
  const waiting = registration?.waiting
  state.applying = true
  const worker = typeof navigator !== 'undefined' ? navigator.serviceWorker : null
  if (!waiting || !worker) {
    window.location.reload()
    return
  }
  worker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

/** For tests: forgets the registration, holds and checks. */
export function resetAppUpdate () {
  clearInterval(timer)
  timer = null
  clearTimeout(idleTimer)
  idleTimer = null
  for (const type of ACTIVITY) window.removeEventListener(type, onActivity, { capture: true })
  registration = null
  busy = () => false
  idleCheck = () => false
  auto = null
  holds.clear()
  state.ready = false
  state.applying = false
  state.registered = false
  if (listening) {
    document.removeEventListener('visibilitychange', onVisibility)
    navigator.serviceWorker?.removeEventListener('controllerchange', onTakenElsewhere)
  }
  listening = false
}

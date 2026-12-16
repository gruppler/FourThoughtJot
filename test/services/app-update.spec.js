import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_MS, FRESH_MS, applyUpdate, holdUpdate, offerUpdate, resetAppUpdate, setBusy, state, watchForUpdates } from 'src/services/app-update.js'

let hidden = false
let reload
let worker

function fakeRegistration () {
  return { update: vi.fn().mockResolvedValue(), waiting: { postMessage: vi.fn() } }
}

const setHidden = (value) => {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  hidden = false
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
  reload = vi.fn()
  vi.stubGlobal('location', { ...window.location, reload })
  worker = new EventTarget()
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker })
  // Long after the page loaded.
  vi.spyOn(performance, 'now').mockReturnValue(FRESH_MS + 60000)
})
afterEach(() => {
  resetAppUpdate()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete document.visibilityState
  delete navigator.serviceWorker
})

describe('app updates', () => {
  it('asks for a new version hourly and on coming back into view', async () => {
    vi.useFakeTimers()
    const registration = fakeRegistration()
    watchForUpdates(registration)
    vi.advanceTimersByTime(CHECK_MS)
    expect(registration.update).toHaveBeenCalledTimes(1)
    setHidden(true)
    setHidden(false)
    expect(registration.update).toHaveBeenCalledTimes(2)
  })

  it('offers a new version while in view, and takes it once out of view', () => {
    const registration = fakeRegistration()
    watchForUpdates(registration)
    offerUpdate(registration)
    expect(state.ready).toBe(true)
    expect(registration.waiting.postMessage).not.toHaveBeenCalled()

    setHidden(true)
    expect(registration.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    expect(reload).not.toHaveBeenCalled()
    worker.dispatchEvent(new Event('controllerchange'))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('takes one found just after the page loaded', () => {
    performance.now.mockReturnValue(FRESH_MS - 1000)
    const registration = fakeRegistration()
    offerUpdate(registration)
    expect(registration.waiting.postMessage).toHaveBeenCalled()
  })

  it('waits while something would be lost, then takes it', () => {
    const registration = fakeRegistration()
    watchForUpdates(registration)
    let staking = true
    setBusy(() => staking)
    holdUpdate('chat-draft', true)
    offerUpdate(registration)
    setHidden(true)
    expect(registration.waiting.postMessage).not.toHaveBeenCalled()
    staking = false
    holdUpdate('chat-draft', false)
    expect(registration.waiting.postMessage).toHaveBeenCalled()
  })

  it('reloads when asked, even mid-work', () => {
    const registration = fakeRegistration()
    setBusy(() => true)
    offerUpdate(registration)
    applyUpdate()
    expect(state.applying).toBe(true)
    expect(registration.waiting.postMessage).toHaveBeenCalled()
  })

  it('follows a version another window took, unless something would be lost', () => {
    const registration = fakeRegistration()
    watchForUpdates(registration)
    holdUpdate('chat-draft', true)
    offerUpdate(registration)
    worker.dispatchEvent(new Event('controllerchange'))
    expect(reload).not.toHaveBeenCalled()
    holdUpdate('chat-draft', false)
    worker.dispatchEvent(new Event('controllerchange'))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

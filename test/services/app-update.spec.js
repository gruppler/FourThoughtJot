import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_MS, FRESH_MS, IDLE_MS, applyUpdate, checkForUpdate, holdUpdate, isBusy, offerUpdate, resetAppUpdate, setAutoUpdate, setBusy, setIdleCheck, state, watchForUpdates } from 'src/services/app-update.js'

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
  setAutoUpdate(true)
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

  it('has nothing under way when the app starts', async () => {
    vi.resetModules()
    const fresh = await import('src/services/app-update.js')
    expect(fresh.isBusy()).toBe(false)
    fresh.holdUpdate('chat-draft', true)
    expect(fresh.isBusy()).toBe(true)
    fresh.resetAppUpdate()
  })

  it("treats a busy check that is not a function as nothing under way", () => {
    setBusy(() => true)
    expect(isBusy()).toBe(true)
    setBusy('staking')
    expect(isBusy()).toBe(false)
  })

  it('keeps checking when asking for a new version fails', async () => {
    vi.useFakeTimers()
    const registration = { ...fakeRegistration(), update: vi.fn().mockRejectedValue(new Error('offline')) }
    watchForUpdates(registration)
    await vi.advanceTimersByTimeAsync(CHECK_MS * 2)
    expect(registration.update).toHaveBeenCalledTimes(2)
  })

  it('listens for the app coming back into view only once', () => {
    const first = fakeRegistration()
    const second = fakeRegistration()
    watchForUpdates(first)
    watchForUpdates(second)
    setHidden(false)
    expect(first.update).not.toHaveBeenCalled()
    expect(second.update).toHaveBeenCalledTimes(1)
  })

  it('takes a version offered without a registration through the one being watched', () => {
    const registration = fakeRegistration()
    watchForUpdates(registration)
    offerUpdate()
    setHidden(true)
    expect(registration.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })

  it('reloads at once when no worker is waiting', () => {
    applyUpdate()
    expect(state.applying).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads at once where there is no navigator to hand over to', () => {
    const registration = fakeRegistration()
    offerUpdate(registration)
    vi.stubGlobal('navigator', undefined)
    applyUpdate()
    expect(registration.waiting.postMessage).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('takes nothing by itself with automatic updates off, until they are turned on', () => {
    setAutoUpdate(false)
    performance.now.mockReturnValue(FRESH_MS - 1000)
    const registration = fakeRegistration()
    watchForUpdates(registration)
    offerUpdate(registration)
    setHidden(true)
    expect(state.ready).toBe(true)
    expect(registration.waiting.postMessage).not.toHaveBeenCalled()
    setAutoUpdate(true)
    expect(registration.waiting.postMessage).toHaveBeenCalled()
  })

  it('waits for the setting to be read', () => {
    resetAppUpdate()
    performance.now.mockReturnValue(FRESH_MS - 1000)
    const registration = fakeRegistration()
    offerUpdate(registration)
    expect(registration.waiting.postMessage).not.toHaveBeenCalled()
    setAutoUpdate(true)
    expect(registration.waiting.postMessage).toHaveBeenCalled()
  })

  it('takes no version while in view when no page says it may', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const registration = fakeRegistration()
    setIdleCheck('feed')
    offerUpdate(registration)
    offerUpdate()
    vi.advanceTimersByTime(IDLE_MS * 2)
    expect(state.ready).toBe(true)
    expect(registration.waiting.postMessage).not.toHaveBeenCalled()
  })

  describe('while in view', () => {
    let registration
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      registration = fakeRegistration()
      watchForUpdates(registration)
    })
    const taken = () => registration.waiting.postMessage.mock.calls.length > 0

    it('takes it once untouched for a while', () => {
      setIdleCheck(() => true)
      offerUpdate(registration)
      vi.advanceTimersByTime(IDLE_MS - 1000)
      window.dispatchEvent(new Event('keydown'))
      vi.advanceTimersByTime(IDLE_MS - 1000)
      expect(taken()).toBe(false)
      vi.advanceTimersByTime(1000)
      expect(taken()).toBe(true)
    })

    it('waits while the page may not reload or something would be lost, then looks again', () => {
      let idle = false
      setIdleCheck(() => idle)
      holdUpdate('vote', true)
      offerUpdate(registration)
      vi.advanceTimersByTime(IDLE_MS * 2)
      idle = true
      vi.advanceTimersByTime(IDLE_MS)
      expect(taken()).toBe(false)
      holdUpdate('vote', false)
      vi.advanceTimersByTime(IDLE_MS)
      expect(taken()).toBe(true)
    })

    it('never does with automatic updates off', () => {
      setIdleCheck(() => true)
      setAutoUpdate(false)
      offerUpdate(registration)
      vi.advanceTimersByTime(IDLE_MS * 3)
      expect(taken()).toBe(false)
    })
  })

  describe('checkForUpdate', () => {
    it('says there is no service worker to ask until one registers', async () => {
      expect(state.registered).toBe(false)
      expect(await checkForUpdate()).toBe('unsupported')
      watchForUpdates({ ...fakeRegistration(), waiting: null })
      expect(state.registered).toBe(true)
    })

    it('reports no new version', async () => {
      const registration = { ...fakeRegistration(), waiting: null }
      watchForUpdates(registration)
      expect(await checkForUpdate()).toBe('current')
      expect(registration.update).toHaveBeenCalled()
      expect(state.ready).toBe(false)
    })

    it('offers a version found waiting, and one still downloading through the updated() hook', async () => {
      const registration = fakeRegistration()
      watchForUpdates(registration)
      expect(await checkForUpdate()).toBe('found')
      expect(state.ready).toBe(true)
      resetAppUpdate()
      watchForUpdates({ ...fakeRegistration(), waiting: null, installing: {} })
      expect(await checkForUpdate()).toBe('found')
      expect(state.ready).toBe(false)
    })

    it('says a version is already waiting without asking again', async () => {
      const registration = fakeRegistration()
      watchForUpdates(registration)
      offerUpdate(registration)
      registration.update.mockClear()
      expect(await checkForUpdate()).toBe('ready')
      expect(registration.update).not.toHaveBeenCalled()
    })

    it('rejects when the request fails', async () => {
      watchForUpdates({ ...fakeRegistration(), update: vi.fn().mockRejectedValue(new Error('offline')) })
      await expect(checkForUpdate()).rejects.toThrow('offline')
    })
  })
})

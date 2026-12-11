import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { FakeBroadcastChannel, postFromAnotherTab } from '../fakes/broadcast-channel.js'
import { KEYS } from 'src/persistence/index.js'
import {
  SESSION_CHANNEL,
  announceSessionChange,
  closeSessionChannel,
  revalidateOnSessionChange
} from 'src/services/session-sync.js'

let stop
afterEach(() => {
  stop?.()
  stop = null
  vi.unstubAllEnvs()
  delete document.visibilityState
})

const fakeSession = (speakerId = 'spk-alice') => ({
  account: speakerId ? { speaker: { speaker_id: speakerId } } : null,
  revalidate: vi.fn(async () => {}),
  forgetLocal: vi.fn()
})

function visibility (state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('session sync', () => {
  describe('PWA', () => {
    it('announces a change to the other tabs only', () => {
      const session = fakeSession()
      stop = revalidateOnSessionChange(session)
      announceSessionChange()
      expect(FakeBroadcastChannel.posted).toEqual([{ name: SESSION_CHANNEL, data: { type: 'session.changed' } }])
      expect(session.revalidate).not.toHaveBeenCalled()
    })

    it('revalidates on a session.changed message from another tab, until stopped', () => {
      const session = fakeSession()
      stop = revalidateOnSessionChange(session)
      postFromAnotherTab(SESSION_CHANNEL, { type: 'something.else' })
      postFromAnotherTab(SESSION_CHANNEL, null)
      postFromAnotherTab('other-channel', { type: 'session.changed' })
      expect(session.revalidate).not.toHaveBeenCalled()
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed' })
      expect(session.revalidate).toHaveBeenCalledTimes(1)
      stop()
      stop = null
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed' })
      expect(session.revalidate).toHaveBeenCalledTimes(1)
    })

    it('announces a logout with its reason and the speaker who left', () => {
      announceSessionChange('logout', 'spk-alice')
      expect(FakeBroadcastChannel.posted).toEqual([
        { name: SESSION_CHANNEL, data: { type: 'session.changed', reason: 'logout', speakerId: 'spk-alice' } }
      ])
    })

    it('forgets the session locally on a logout of its speaker from another tab, without revalidating', () => {
      const session = fakeSession()
      stop = revalidateOnSessionChange(session)
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed', reason: 'logout', speakerId: 'spk-alice' })
      expect(session.forgetLocal).toHaveBeenCalledTimes(1)
      expect(session.revalidate).not.toHaveBeenCalled()
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed', reason: 'login' })
      expect(session.forgetLocal).toHaveBeenCalledTimes(1)
      expect(session.revalidate).toHaveBeenCalledTimes(1)
    })

    it('revalidates on a logout of another speaker than its own', () => {
      const session = fakeSession('spk-reader')
      stop = revalidateOnSessionChange(session)
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed', reason: 'logout', speakerId: 'spk-alice' })
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed', reason: 'logout' })
      expect(session.forgetLocal).not.toHaveBeenCalled()
      expect(session.revalidate).toHaveBeenCalledTimes(2)
    })

    it('reopens the channel after it was closed', () => {
      announceSessionChange()
      closeSessionChannel()
      closeSessionChannel()
      const session = fakeSession()
      stop = revalidateOnSessionChange(session)
      postFromAnotherTab(SESSION_CHANNEL, { type: 'session.changed' })
      expect(session.revalidate).toHaveBeenCalledTimes(1)
    })

    it('works without BroadcastChannel', () => {
      vi.stubGlobal('BroadcastChannel', undefined)
      try {
        const session = fakeSession()
        announceSessionChange()
        stop = revalidateOnSessionChange(session)
        visibility('visible')
        expect(session.revalidate).toHaveBeenCalledTimes(1)
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })

  it('revalidates when the document becomes visible, until stopped', () => {
    const session = fakeSession()
    stop = revalidateOnSessionChange(session)
    visibility('hidden')
    expect(session.revalidate).not.toHaveBeenCalled()
    visibility('visible')
    expect(session.revalidate).toHaveBeenCalledTimes(1)
    stop()
    stop = null
    visibility('visible')
    expect(session.revalidate).toHaveBeenCalledTimes(1)
  })

  describe('extension', () => {
    beforeEach(() => vi.stubEnv('MODE', 'bex'))

    it('revalidates when the stored account moves to another speaker, until stopped', async () => {
      const fake = installWebExt()
      const session = fakeSession('spk-alice')
      stop = revalidateOnSessionChange(session)
      await fake.storage.local.set({ [KEYS.account]: { speaker: { speaker_id: 'spk-alice' } } })
      await fake.storage.local.set({ [KEYS.draft]: { thought: 'x' } })
      fake.storage.onChanged.dispatch({ [KEYS.account]: { newValue: { speaker: { speaker_id: 'spk-reader' } } } }, 'sync')
      expect(session.revalidate).not.toHaveBeenCalled()
      await fake.storage.local.set({ [KEYS.account]: { speaker: { speaker_id: 'spk-reader' } } })
      expect(session.revalidate).toHaveBeenCalledTimes(1)
      stop()
      stop = null
      await fake.storage.local.set({ [KEYS.account]: { speaker: { speaker_id: 'spk-other' } } })
      expect(session.revalidate).toHaveBeenCalledTimes(1)
    })

    it('forgets the session locally when the stored account is removed, without revalidating', async () => {
      const fake = installWebExt()
      const session = fakeSession('spk-alice')
      stop = revalidateOnSessionChange(session)
      await fake.storage.local.set({ [KEYS.account]: { speaker: { speaker_id: 'spk-alice' } } })
      await fake.storage.local.remove(KEYS.account)
      expect(session.forgetLocal).toHaveBeenCalledTimes(1)
      expect(session.revalidate).not.toHaveBeenCalled()
    })

    it('ignores the removal of the stored account by a context that already forgot it', async () => {
      const fake = installWebExt()
      const session = fakeSession(null)
      stop = revalidateOnSessionChange(session)
      await fake.storage.local.set({ [KEYS.account]: { speaker: { speaker_id: 'spk-alice' } } })
      session.revalidate.mockClear()
      await fake.storage.local.remove(KEYS.account)
      expect(session.forgetLocal).not.toHaveBeenCalled()
      expect(session.revalidate).not.toHaveBeenCalled()
    })

    it('treats a missing account and a removed one alike', async () => {
      const fake = installWebExt()
      const session = fakeSession(null)
      stop = revalidateOnSessionChange(session)
      fake.storage.onChanged.dispatch({ [KEYS.account]: { oldValue: { speaker: {} } } }, 'local')
      expect(session.revalidate).not.toHaveBeenCalled()
    })

    it('never posts on a BroadcastChannel', () => {
      installWebExt()
      announceSessionChange()
      expect(FakeBroadcastChannel.posted).toEqual([])
    })

    it('uses chrome when there is no browser global', async () => {
      const fake = installWebExt()
      delete globalThis.browser
      const session = fakeSession()
      stop = revalidateOnSessionChange(session)
      await fake.storage.local.set({ [KEYS.account]: null })
      expect(session.revalidate).toHaveBeenCalledTimes(1)
      await fake.storage.local.remove(KEYS.account)
      expect(session.forgetLocal).toHaveBeenCalledTimes(1)
    })

    it('works without the storage API, still on visibility', () => {
      const session = fakeSession()
      stop = revalidateOnSessionChange(session)
      visibility('visible')
      expect(session.revalidate).toHaveBeenCalledTimes(1)
    })
  })
})

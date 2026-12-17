import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { createPinia, setActivePinia } from 'pinia'
import { useSessionStore } from 'src/stores/session.js'
import { useRepliesSeenStore } from 'src/stores/replies-seen.js'

describe('useRepliesSeenStore', () => {
  beforeEach(async () => {
    atNodeOrigin()
    globalThis.localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-02-01T12:00:00Z'))
    rhizome.signIn('alice')
    await useSessionStore().init()
  })
  afterEach(resetApp)

  it('counts only replies since first use as new, then since the thread was opened', () => {
    const seen = useRepliesSeenStore()
    expect(seen.isNew({ id: 1, last_reply_at: '2026-01-31T00:00:00Z' })).toBe(false)
    const later = { id: 1, last_reply_at: '2026-02-01T13:00:00Z' }
    expect(seen.isNew(later)).toBe(true)
    vi.setSystemTime(new Date('2026-02-01T14:00:00Z'))
    seen.markSeen(1)
    expect(seen.isNew(later)).toBe(false)
    expect(seen.isNew({ id: 1, last_reply_at: '2026-02-01T15:00:00Z' })).toBe(true)
  })

  it('starts counting when the reader starts, not at the first reply it meets', () => {
    const seen = useRepliesSeenStore()
    seen.start()
    vi.setSystemTime(new Date('2026-02-01T13:00:00Z'))
    expect(seen.isNew({ id: 5, last_reply_at: '2026-02-01T12:30:00Z' })).toBe(true)
  })

  it('never marks a thought without replies, nor a peer\'s', () => {
    const seen = useRepliesSeenStore()
    expect(seen.isNew({ id: 2 })).toBe(false)
    expect(seen.isNew({ id: 3, remote: true, last_reply_at: '2026-02-02T00:00:00Z' })).toBe(false)
  })

  it('remembers what was seen across a reload', async () => {
    vi.setSystemTime(new Date('2026-02-01T13:00:00Z'))
    useRepliesSeenStore().markSeen(4)
    setActivePinia(createPinia())
    await useSessionStore().init()
    expect(useRepliesSeenStore().isNew({ id: 4, last_reply_at: '2026-02-01T12:30:00Z' })).toBe(false)
    expect(useRepliesSeenStore().isNew({ id: 4, last_reply_at: '2026-02-01T13:30:00Z' })).toBe(true)
  })
})

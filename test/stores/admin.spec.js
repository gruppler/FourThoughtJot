import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useAdminStore } from 'src/stores/admin.js'

beforeEach(() => {
  setActivePinia(createPinia())
  atNodeOrigin()
})
afterEach(resetApp)

describe('admin store', () => {
  it('reads the counts, and leaves at nothing what a node cannot say', async () => {
    rhizome.signIn('ada')
    await useSessionStore().init()
    rhizome.state.pairRequests = [{ node_id: 'a', name: 'A' }, { node_id: 'b', name: 'B' }]
    rhizome.state.exchanges = null // answers 404 below
    rhizome.state.updateStatus = null
    const admin = useAdminStore()
    await admin.refresh()
    expect(admin.requests).toBe(2)
    expect(admin.approvals).toBe(0)
    expect(admin.updateReady).toBe(false)
  })

  it('counts an update of Jot itself as ready', async () => {
    rhizome.signIn('ada')
    await useSessionStore().init()
    rhizome.state.jotUpdate = { version: '1.0.0', update_available: true }
    const admin = useAdminStore()
    await admin.refresh()
    expect(admin.updateReady).toBe(true)
  })

  it('counts held approvals and a ready update, and forgets them on reset', async () => {
    rhizome.signIn('ada')
    await useSessionStore().init()
    rhizome.state.exchanges.exchanges = [{ status: 'held', approved: false, action: 'claim' }]
    rhizome.state.updateStatus.update_available = true
    const admin = useAdminStore()
    await admin.refresh()
    expect(admin.approvals).toBe(1)
    expect(admin.updateReady).toBe(true)
    admin.reset()
    expect(admin.approvals).toBe(0)
    expect(admin.updateReady).toBe(false)
  })
})

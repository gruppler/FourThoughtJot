import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useCitedBy } from 'src/composables/cited-by.js'

let scope
beforeEach(() => {
  atNodeOrigin()
  scope = effectScope()
})
afterEach(async () => {
  scope.stop()
  await resetApp()
})

const citedBy = (source) => scope.run(() => useCitedBy(source)).entries
const ids = (entries) => entries.value.map((entry) => entry.id)

describe('useCitedBy', () => {
  it('lists this node\'s and a peer\'s, newest first and those without a time last, each once', async () => {
    vi.spyOn(useRhizome(), 'list').mockResolvedValue({ entries: [{ id: 5 }, { id: 6 }, { id: 7, stake_id: 's7', timestamp: '2026-12-01' }] })
    vi.spyOn(useRhizome(), 'peerSearch').mockResolvedValue({ entries: [
      { id: 8, references: ['s1'], timestamp: '2026-12-02' },
      { id: 9, stake_id: 's7', references: ['s1'], timestamp: '2026-12-01' },
      { id: 10 }
    ] })
    const entries = citedBy(() => ({ id: 1, stake: 's1', peers: ['peer-1'], version: 1 }))
    await flushPromises()
    expect(ids(entries)).toEqual([8, 7, 5, 6])
    expect(entries.value[0]).toMatchObject({ remote: true, peer_id: 'peer-1' })
  })

  it('lists none from a node that fails or answers with none', async () => {
    const list = vi.spyOn(useRhizome(), 'list').mockRejectedValueOnce(new Error('down')).mockResolvedValue({})
    const search = vi.spyOn(useRhizome(), 'peerSearch').mockRejectedValueOnce(new Error('down')).mockResolvedValue({})
    const version = ref(1)
    const entries = citedBy(() => ({ id: 1, stake: 's1', peers: ['peer-1'], version: version.value }))
    await flushPromises()
    expect(entries.value).toEqual([])
    version.value = 2
    await nextTick()
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(2)
    expect(search).toHaveBeenCalledTimes(2)
    expect(entries.value).toEqual([])
  })

  it('asks only the peers about a thought this node has no id for, and nobody about none', async () => {
    const list = vi.spyOn(useRhizome(), 'list')
    const search = vi.spyOn(useRhizome(), 'peerSearch').mockResolvedValue({ entries: [{ id: 8, references: ['s1'] }] })
    const stake = ref('s1')
    const entries = citedBy(() => (stake.value ? { stake: stake.value, peers: ['peer-1'] } : {}))
    await flushPromises()
    expect(ids(entries)).toEqual([8])
    stake.value = null
    await nextTick()
    await flushPromises()
    expect(entries.value).toEqual([])
    expect(list).not.toHaveBeenCalled()
    expect(search).toHaveBeenCalledTimes(1)
  })
})

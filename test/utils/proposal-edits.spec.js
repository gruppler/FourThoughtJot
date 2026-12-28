import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSessionStore } from 'src/stores/session.js'
import { keepDiscards, keepEdits, keepOnly, keptDiscards, keptEdits } from 'src/utils/proposal-edits.js'

const KEY = 'fourthought-proposal-edits:https://node.test\nspk-alice'

const as = (speaker, node = 'https://node.test') => {
  const session = useSessionStore()
  session.account = speaker ? { speaker: { speaker_id: speaker } } : null
  session.nodeUrl = node
}

beforeEach(() => {
  setActivePinia(createPinia())
  as('spk-alice')
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('discards not yet told', () => {
  it('are kept across a refresh for the speaker, and forgotten with none left', () => {
    keepDiscards(['7'])
    setActivePinia(createPinia())
    as('spk-alice')
    expect(keptDiscards()).toEqual(['7'])
    as('spk-bob')
    expect(keptDiscards()).toEqual([])
    as('spk-alice')
    keepDiscards([])
    expect(Object.keys(localStorage).filter((k) => k.startsWith('fourthought-proposal-discards:'))).toEqual([])
  })

  it('are none while signed out, or where they cannot be read or kept', () => {
    as(null)
    keepDiscards(['7'])
    expect(keptDiscards()).toEqual([])
    as('spk-alice')
    localStorage.setItem('fourthought-proposal-discards:https://node.test\nspk-alice', '{')
    expect(keptDiscards()).toEqual([])
    vi.stubGlobal('localStorage', { getItem: () => null, setItem () { throw new Error('full') }, clear () {} })
    expect(() => keepDiscards(['7'])).not.toThrow()
  })
})

describe('proposal-edits', () => {
  it('keeps edits to a proposal across a refresh, with whether the editor was open', () => {
    keepEdits('7', { thought: 'Edited.' }, true)
    setActivePinia(createPinia())
    as('spk-alice')
    expect(keptEdits('7')).toEqual({ edits: { thought: 'Edited.' }, editing: true })
    expect(keptEdits('8')).toBeNull()
  })

  it('keeps an open editor with no edits yet, and forgets a proposal with nothing to keep', () => {
    keepEdits('7', null, true)
    expect(keptEdits('7')).toEqual({ edits: {}, editing: true })
    keepEdits('7', {}, false)
    expect(keptEdits('7')).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('keeps edits apart for each speaker and node, and none while signed out', () => {
    keepEdits('7', { thought: 'Alice' }, false)
    as('spk-bob')
    expect(keptEdits('7')).toBeNull()
    as('spk-alice', 'https://other.test')
    expect(keptEdits('7')).toBeNull()
    as(null)
    keepEdits('9', { thought: 'Nobody' }, false)
    expect(keptEdits('9')).toBeNull()
    as('spk-alice')
    expect(keptEdits('7')).toEqual({ edits: { thought: 'Alice' }, editing: false })
    expect(keptEdits('9')).toBeNull()
  })

  it('reads nothing back from a damaged or unexpected saved value', () => {
    localStorage.setItem(KEY, '{not json')
    expect(keptEdits('7')).toBeNull()
    localStorage.setItem(KEY, JSON.stringify([1, 2]))
    expect(keptEdits('0')).toBeNull()
    localStorage.setItem(KEY, JSON.stringify({ 7: { edits: 'text' } }))
    expect(keptEdits('7')).toBeNull()
  })

  it('still works when the browser refuses to store', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError') },
      removeItem: () => {}
    })
    expect(() => keepEdits('7', { thought: 'Edited.' }, false)).not.toThrow()
    expect(keptEdits('7')).toBeNull()
  })

  it('forgets every proposal that no longer waits, and leaves storage alone when all still wait', () => {
    keepEdits('7', { thought: 'Seven' }, false)
    keepEdits('8', { thought: 'Eight' }, true)
    const real = localStorage
    const setItem = vi.fn((key, value) => real.setItem(key, value))
    vi.stubGlobal('localStorage', { getItem: (key) => real.getItem(key), setItem, removeItem: (key) => real.removeItem(key) })
    keepOnly([7, 8])
    expect(setItem).not.toHaveBeenCalled()
    keepOnly([8])
    expect(keptEdits('7')).toBeNull()
    expect(keptEdits('8')).toEqual({ edits: { thought: 'Eight' }, editing: true })
    keepOnly([])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('forgets nothing while signed out', () => {
    keepEdits('7', { thought: 'Seven' }, false)
    as(null)
    keepOnly([])
    as('spk-alice')
    expect(keptEdits('7')).toEqual({ edits: { thought: 'Seven' }, editing: false })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { MAX_IDLE, readReferences } from 'src/services/rhizome/reference-batches.js'

const LATER = 'too many remote references in one request; retry later'
const ids = (n) => Array.from({ length: n }, (_, i) => `s${i}`)

beforeEach(() => {
  atNodeOrigin()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  return resetApp()
})

/** A node that reads the first `lookups` ids of a request it can and puts off the rest. */
function node (lookups, stuck = []) {
  return vi.spyOn(useRhizome(), 'references').mockImplementation(async (asked) => {
    const entries = {}
    const unavailable = {}
    let left = lookups
    for (const id of asked) {
      // A thought whose node is slow uses up the time for all after it.
      if (stuck.includes(id)) left = 0
      if (left-- > 0) entries[id] = { id }
      else unavailable[id] = LATER
    }
    return { entries, unavailable }
  })
}

async function read (wanted, { current = () => true } = {}) {
  const taken = {}
  const putOff = []
  const reading = readReferences(wanted, 'peer-1', {
    current,
    take: (id, result) => { taken[id] = result },
    putOff: (left, err) => putOff.push([left, err])
  })
  await vi.runAllTimersAsync()
  await reading
  return { taken, putOff }
}

describe('readReferences', () => {
  it('asks again for what the node put off until it has them all', async () => {
    const references = node(10)
    const { taken, putOff } = await read(ids(65))
    expect(Object.keys(taken).sort()).toEqual(ids(65).sort())
    expect(Object.values(taken).every((one) => one.entry)).toBe(true)
    expect(putOff).toEqual([])
    expect(references).toHaveBeenCalledTimes(7)
    for (const [asked, peer] of references.mock.calls) {
      expect(asked.length).toBeLessThanOrEqual(50)
      expect(peer).toBe('peer-1')
    }
  })

  it('reads the others when one is always too slow, and leaves that one for later', async () => {
    node(10, ['s0'])
    const { taken, putOff } = await read(ids(5))
    expect(Object.keys(taken).sort()).toEqual(['s1', 's2', 's3', 's4'])
    expect(putOff).toEqual([[['s0'], undefined]])
  })

  it('gives up on a node that keeps putting everything off', async () => {
    const references = node(0)
    const { taken, putOff } = await read(ids(3))
    expect(references).toHaveBeenCalledTimes(MAX_IDLE)
    expect(taken).toEqual({})
    expect(putOff[0][0].sort()).toEqual(ids(3))
  })

  it('keeps any other reason as final', async () => {
    vi.spyOn(useRhizome(), 'references').mockResolvedValue({ entries: {}, unavailable: { s0: 'referenced thought unavailable' } })
    expect((await read(['s0'])).taken).toEqual({ s0: { unavailable: true, reason: 'referenced thought unavailable' } })
  })

  it('goes on to the next batch after one that failed', async () => {
    const references = node(50)
    const boom = new Error('boom')
    references.mockRejectedValueOnce(boom)
    const { taken, putOff } = await read(ids(60))
    expect(putOff).toEqual([[ids(50), boom]])
    expect(Object.keys(taken)).toEqual(ids(60).slice(50))
  })

  it('stops while waiting once no longer wanted', async () => {
    const references = node(0)
    await read(ids(3), { current: () => vi.getTimerCount() === 0 && references.mock.calls.length < 2 })
    expect(references.mock.calls.length).toBeLessThanOrEqual(2)
  })
})

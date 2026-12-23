import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followRun } from 'src/services/runs.js'

const network = { kind: 'network', message: 'offline' }
/** `status()` answers each of `answers` in turn; one with a `kind` is thrown. */
const answers = (...list) => vi.fn(async () => {
  const next = list.length > 1 ? list.shift() : list[0]
  if (next.kind) throw next
  return next
})
const done = { status: 'completed', result: { response: 'Hi' } }
const valid = () => true

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('followRun', () => {
  it('keeps asking while the server is out of reach, as long as its patience lasts', async () => {
    const status = answers({ status: 'running' }, network, { kind: 'server', status: 502 }, done)
    const run = followRun({ status, valid, patience: Infinity })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await run).toEqual({ response: 'Hi' })

    const failed = followRun({ status: answers(network), valid, patience: 5000 }).catch((err) => err)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await failed).toBe(network)
  })

  it('gives up at once without patience, and on a definite answer', async () => {
    await expect(followRun({ status: answers(network), valid })).rejects.toBe(network)
    const gone = { kind: 'notFound', status: 404 }
    await expect(followRun({ status: answers(gone), valid, patience: Infinity })).rejects.toBe(gone)
  })

  it('asks for the status of a run the socket does not know', async () => {
    let socket
    vi.stubGlobal('WebSocket', class { constructor () { socket = this } close () { this.onclose?.() } })
    const gone = { kind: 'notFound', status: 404 }
    const status = answers(gone)
    const run = followRun({ url: 'ws://x', status, valid }).catch((err) => err)
    socket.onmessage({ data: JSON.stringify({ type: 'failed', error: 'Unknown run_id' }) })
    expect(await run).toBe(gone)
    expect(status).toHaveBeenCalledTimes(1)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { relayTransport } from 'src/services/rhizome/relay-transport.js'
import { unpackFile } from 'src/services/rhizome/file-message.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'

const req = { method: 'POST', path: '/api/fourthought/vote', body: { id: 1 }, headers: { 'X-Rhizome-CSRF': 't' } }

describe('relayTransport', () => {
  it('packs a file for the message, whole', async () => {
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(async () => ({ ok: true, res: { status: 201, data: {} } }))
    const text = 'é'.repeat(40000)
    await relayTransport(fake)({ method: 'POST', path: '/x', file: new File([text], 'notes.txt', { type: 'text/plain' }) })
    const [{ req: sent }] = fake.runtime.sendMessage.mock.calls[0]
    const back = unpackFile(JSON.parse(JSON.stringify(sent)).file)
    expect([back.name, back.type]).toEqual(['notes.txt', 'text/plain'])
    expect(await back.text()).toBe(text)
  })

  it('sends a rhizome message and resolves the response', async () => {
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(async () => ({ ok: true, res: { status: 403, data: { error: 'x' } } }))
    await expect(relayTransport(fake)(req)).resolves.toEqual({ status: 403, data: { error: 'x' } })
    expect(fake.runtime.sendMessage).toHaveBeenCalledWith({ type: 'rhizome', req })
  })

  it('rethrows a relayed error as a RhizomeError', async () => {
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(async () => ({
      ok: false,
      error: { kind: 'permission', status: 0, message: 'No home node set', data: null }
    }))
    const err = await relayTransport(fake)(req).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err).toMatchObject({ kind: 'permission', status: 0, message: 'No home node set', data: null })
  })

  it('keeps the unsent flag of a relayed offline error', async () => {
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(async () => ({
      ok: false,
      error: { kind: 'network', status: 0, message: 'offline', data: { unsent: true } }
    }))
    const err = await relayTransport(fake)({ method: 'POST', path: '/x' }).catch((e) => e)
    expect(err).toMatchObject({ kind: 'network', data: { unsent: true } })
  })

  it('keeps the status and data of a relayed error', async () => {
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(async () => ({
      ok: false,
      error: { kind: 'server', status: 502, message: 'bad gateway', data: { error: 'bad gateway' } }
    }))
    await expect(relayTransport(fake)(req)).rejects.toMatchObject({
      kind: 'server', status: 502, message: 'bad gateway', data: { error: 'bad gateway' }
    })
  })

  it('throws a network error when the background is unreachable', async () => {
    const fake = installWebExt()
    const err = await relayTransport(fake)(req).catch((e) => e)
    expect(err).toBeInstanceOf(RhizomeError)
    expect(err.kind).toBe('network')
    expect(err.message).toMatch(/Receiving end does not exist/)
  })

  it('throws a network error when sendMessage rejects with a non-error', async () => {
    const fake = installWebExt()
    fake.runtime.sendMessage = vi.fn(() => Promise.reject('gone')) // eslint-disable-line prefer-promise-reject-errors
    await expect(relayTransport(fake)(req)).rejects.toMatchObject({ kind: 'network', message: 'gone' })
  })

  it('throws a network error when the background gives no reply', async () => {
    const fake = installWebExt()
    fake.runtime.onMessage.addListener(() => undefined)
    await expect(relayTransport(fake)(req)).rejects.toMatchObject({
      kind: 'network', message: 'No reply from the extension background'
    })
  })
})

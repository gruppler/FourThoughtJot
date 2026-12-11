import { describe, expect, it } from 'vitest'
import { KINDS, RhizomeError, classify } from 'src/services/rhizome/errors.js'

const table = [
  [401, {}, 'auth'],
  [403, { error: 'invalid CSRF token' }, 'csrf'],
  [403, { error: 'Invalid CSRF token' }, 'csrf'],
  [403, { error: 'cross-origin operator requests are not allowed' }, 'origin'],
  [403, { error: 'staking is not enabled for this account' }, 'forbidden'],
  [403, { message: 'CSRF check failed' }, 'csrf'],
  [403, null, 'forbidden'],
  [403, 'csrf', 'forbidden'],
  [403, { error: 42 }, 'forbidden'],
  [400, { error: 'thought is required' }, 'validation'],
  [404, { error: 'not found' }, 'notFound'],
  [429, { error: 'slow down' }, 'rateLimited'],
  [500, { error: 'boom' }, 'server'],
  [502, null, 'server'],
  [418, { error: 'teapot' }, 'server']
]

describe('classify', () => {
  it.each(table)('(%i, %j) is %s', (status, data, kind) => {
    expect(classify(status, data)).toBe(kind)
  })

  it('only returns members of KINDS', () => {
    for (const [status, data] of table) expect(KINDS).toContain(classify(status, data))
  })
})

describe('KINDS', () => {
  it('is the frozen list of error kinds', () => {
    expect(KINDS).toEqual([
      'auth', 'csrf', 'origin', 'forbidden', 'validation',
      'notFound', 'rateLimited', 'network', 'permission', 'server'
    ])
    expect(Object.isFrozen(KINDS)).toBe(true)
  })
})

describe('RhizomeError', () => {
  it('is an Error carrying kind, status and data', () => {
    const data = { error: 'invalid CSRF token' }
    const err = new RhizomeError('csrf', { status: 403, data })
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('RhizomeError')
    expect(err).toMatchObject({ kind: 'csrf', status: 403, data, message: 'invalid CSRF token' })
  })

  it('takes the message from data.message when data.error is absent', () => {
    expect(new RhizomeError('server', { status: 500, data: { message: 'oops' } }).message).toBe('oops')
  })

  it('falls back to HTTP <status> without a usable data message', () => {
    expect(new RhizomeError('server', { status: 502, data: null }).message).toBe('HTTP 502')
    expect(new RhizomeError('server', { status: 500, data: 'text' }).message).toBe('HTTP 500')
    expect(new RhizomeError('server', { status: 503, data: { error: '' } }).message).toBe('HTTP 503')
    expect(new RhizomeError('server', { status: 504, data: { error: '', message: '' } }).message).toBe('HTTP 504')
  })

  it('skips an empty data.error for data.message', () => {
    expect(new RhizomeError('server', { status: 500, data: { error: '', message: 'oops' } }).message).toBe('oops')
  })

  it('prefers an explicit message', () => {
    expect(new RhizomeError('network', { message: 'offline' })).toMatchObject({
      kind: 'network', status: 0, data: null, message: 'offline'
    })
  })

  it('defaults every option', () => {
    expect(new RhizomeError('network')).toMatchObject({ kind: 'network', status: 0, data: null, message: 'HTTP 0' })
  })
})

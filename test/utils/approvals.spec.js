import { describe, expect, it } from 'vitest'
import { approvalGroups, identityPending, pendingCount } from 'src/utils/approvals.js'

const held = (extra) => ({ status: 'held', approved: false, ...extra })
const pending = (reason) => ({ result: { canonical_transport: { status: 'pending', reason_code: reason } } })

describe('approvals', () => {
  it('counts source requests and held items that wait on a decision, as Rhizome does', () => {
    const claim = held({ id: 'claim', action: 'claim' })
    const reply = held({ id: 'reply', action: 'reply', approved: true })
    const data = {
      admin: true,
      source_requests: [{ source: { name: 'Willow' } }],
      reference_retention: [{ id: 'r' }],
      exchanges: [
        claim,
        reply,
        held({ id: 'vote', action: 'vote' }),
        { id: 'done', status: 'accepted', action: 'reply', approved: true }
      ]
    }
    const groups = approvalGroups(data)
    expect(groups.decide).toEqual([claim])
    expect(groups.waiting).toEqual([reply])
    expect(groups.requests).toHaveLength(1)
    expect(groups.retention).toEqual([{ id: 'r' }])
    expect(pendingCount(data)).toBe(2)
  })

  it('names why an identity is pending', () => {
    expect(identityPending(held(pending('origin-trust-required')))).toBe('origin')
    expect(identityPending(held(pending('speaker-upgrade-required')))).toBe('upgrade')
    expect(identityPending(held(pending('speaker-approval-required')))).toBe('speaker')
    expect(identityPending(held(pending('something-else')))).toBe('verify')
    // A reason on one of its sources counts as well.
    expect(identityPending(held({ result: { canonical_transport: { status: 'pending', sources: [{ reason_code: 'origin-trust-required' }] } } }))).toBe('origin')
    expect(identityPending({ ...held(pending('origin-trust-required')), status: 'accepted' })).toBe('')
    expect(identityPending(held({ result: { canonical_transport: { status: 'done' } } }))).toBe('')
    expect(identityPending(held({}))).toBe('')
  })

  it('is empty for a non-admin', () => {
    const data = { admin: false, source_requests: [{}], exchanges: [held({ action: 'claim' })], reference_retention: [{}] }
    expect(approvalGroups(data)).toEqual({ requests: [], decide: [], waiting: [], retention: [] })
    expect(pendingCount(data)).toBe(0)
  })

  it('is empty for an admin with nothing waiting', () => {
    expect(approvalGroups({ admin: true })).toEqual({ requests: [], decide: [], waiting: [], retention: [] })
    expect(pendingCount({ admin: true })).toBe(0)
  })
})

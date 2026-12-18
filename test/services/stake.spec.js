import { describe, expect, it } from 'vitest'
import { NODE } from '../msw/server.js'
import { DRAFT_FIELDS, isThoughtId, parseReference, stakePayload, threadId } from 'src/services/rhizome/stake.js'

const DEFAULTS = {
  thought: '',
  type: 'statement',
  domain: 'cognicism',
  verity: 0.5,
  valence: 0,
  tier: 'local',
  reply_to: null,
  peer_id: null,
  references: [],
  iris_assessment_receipt: null
}

describe('stakePayload', () => {
  const base = { ...DEFAULTS, thought: '  The river is rising.  ' }

  it('maps a draft to the stake body', () => {
    expect(stakePayload({ ...base, references: [{ id: 3, preview: 'x' }, { id: 'fourthought:stake:a' }] })).toEqual({
      thought: 'The river is rising.',
      type: 'statement',
      domain: 'cognicism',
      verity: 0.5,
      valence: 0,
      tier: 'local',
      reply_to: null,
      references: [3, 'fourthought:stake:a']
    })
  })

  it('does not cite the thought it replies to', () => {
    expect(stakePayload({ ...base, reply_to: 217, references: [{ id: 217 }, { id: 3 }] }).references).toEqual([3])
  })

  it('sends verity 0.5 for a question', () => {
    expect(stakePayload({ ...base, type: 'question', verity: 0.9 }).verity).toBe(0.5)
  })

  it('clamps verity and valence', () => {
    expect(stakePayload({ ...base, verity: 1.4, valence: -3 })).toMatchObject({ verity: 1, valence: -1 })
    expect(stakePayload({ ...base, verity: -0.2, valence: 2 })).toMatchObject({ verity: 0, valence: 1 })
  })

  it('falls back to the defaults for values that are not numbers', () => {
    expect(stakePayload({ ...base, verity: 'x', valence: undefined })).toMatchObject({ verity: 0.5, valence: 0 })
  })

  it('normalizes the domain', () => {
    expect(stakePayload({ ...base, domain: ' General ' }).domain).toBe('cognicism')
  })

  it('includes peer_id only when set', () => {
    expect(stakePayload(base)).not.toHaveProperty('peer_id')
    expect(stakePayload({ ...base, reply_to: 'x', peer_id: 'rhizome:peer' })).toMatchObject({ reply_to: 'x', peer_id: 'rhizome:peer' })
  })

  it('includes the receipt only when it is a non-empty string', () => {
    expect(stakePayload({ ...base, iris_assessment_receipt: '' })).not.toHaveProperty('iris_assessment_receipt')
    expect(stakePayload({ ...base, iris_assessment_receipt: 7 })).not.toHaveProperty('iris_assessment_receipt')
    expect(stakePayload({ ...base, iris_assessment_receipt: 'r' }).iris_assessment_receipt).toBe('r')
  })

  it('tolerates a draft without thought, reply or references', () => {
    expect(stakePayload({ type: 'statement', domain: 'art', tier: 'global' })).toMatchObject({
      thought: '',
      reply_to: null,
      references: []
    })
  })
})

describe('parseReference', () => {
  it.each([
    ['42', 42],
    [' 7 ', 7],
    ['fourthought:stake:node.test:5', 'fourthought:stake:node.test:5'],
    [`${NODE}/t/12`, 12],
    [`${NODE}/t/12?peer=x`, 12],
    [`${NODE}/t/12#top`, 12],
    [`${NODE}/t/fourthought%3Astake%3Aabc`, 'fourthought:stake:abc']
  ])('%s → %j', (input, id) => {
    expect(parseReference(input, NODE)).toBe(id)
  })

  it.each([
    '0', '-3', '1.5', 'abc', '', undefined, null,
    'https://example.com/article',
    'https://other.test/t/12',
    `${NODE}/t/`,
    `${NODE}/t/abc`,
    `${NODE}/t/%E0%A4%A`,
    `${NODE}/feed`
  ])('rejects %j', (input) => {
    expect(parseReference(input, NODE)).toBeNull()
  })

  it('accepts only ids without a node', () => {
    expect(parseReference(`${NODE}/t/12`, null)).toBeNull()
    expect(parseReference('12', null)).toBe(12)
  })

  it('threadId reads only thread URLs', () => {
    expect(threadId(`${NODE}/t/9`, NODE)).toBe(9)
    expect(threadId('9', NODE)).toBeNull()
    expect(threadId(undefined, NODE)).toBeNull()
  })
})

describe('isThoughtId', () => {
  it.each([1, 42, 'fourthought:stake:a'])('accepts %j', (id) => expect(isThoughtId(id)).toBe(true))
  it.each([0, -1, 1.5, '1', 'fourthought:stake:', 'x', null, undefined])('rejects %j', (id) => expect(isThoughtId(id)).toBe(false))
})

describe('DRAFT_FIELDS', () => {
  it('never validates a receipt', () => {
    expect(DRAFT_FIELDS).not.toHaveProperty('iris_assessment_receipt')
  })
})

describe('stakePayload mentions', () => {
  const draft = { thought: ' Ask @Carol and @Bob ', type: 'statement', domain: 'cognicism', verity: 0.5, valence: 0, tier: 'local', references: [] }
  const carol = { node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }

  it('sends the speakers still named, and nothing without any', () => {
    expect(stakePayload({ ...draft, mentions: [carol, { node_id: 'n', speaker_id: 's', name: 'Dan' }] }).mentions).toEqual([carol])
    expect('mentions' in stakePayload({ ...draft, mentions: [] })).toBe(false)
    expect('mentions' in stakePayload(draft)).toBe(false)
  })
})

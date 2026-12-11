import { describe, expect, it } from 'vitest'
import {
  ALLOWED_DOMAINS,
  ALLOWED_TIERS,
  ALLOWED_TYPES,
  normalizeDomain
} from 'src/constants/fourthought.js'
import * as constants from 'src/constants/fourthought.js'

describe('FourThought constants', () => {
  it('mirror Rhizome', () => {
    expect(ALLOWED_DOMAINS).toEqual(['cognicism', 'health', 'art', 'finance', 'research'])
    expect(ALLOWED_TYPES).toEqual(['statement', 'reflection', 'prediction', 'question'])
    expect(ALLOWED_TIERS).toEqual(['private', 'local', 'global'])
  })

  it('export only what the app uses', () => {
    expect(Object.keys(constants).sort()).toEqual([
      'ALLOWED_DOMAINS', 'ALLOWED_TIERS', 'ALLOWED_TYPES', 'normalizeDomain'
    ])
  })
})

describe('normalizeDomain', () => {
  it.each([
    ['general', 'cognicism'],
    [' General ', 'cognicism'],
    ['Health', 'health'],
    ['  art ', 'art'],
    ['research', 'research']
  ])('%j → %s', (value, expected) => {
    expect(normalizeDomain(value)).toBe(expected)
  })

  it('falls back for an unknown domain', () => {
    expect(normalizeDomain('astrology')).toBe('cognicism')
    expect(normalizeDomain('astrology', 'finance')).toBe('finance')
    expect(normalizeDomain('astrology', null)).toBeNull()
  })

  it('uses the fallback for an empty value', () => {
    expect(normalizeDomain(undefined)).toBe('cognicism')
    expect(normalizeDomain('', 'health')).toBe('health')
    expect(normalizeDomain(null, null)).toBeNull()
  })
})

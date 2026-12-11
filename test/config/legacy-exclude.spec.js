import { describe, expect, it } from 'vitest'
import { legacyExclude } from '../legacy-exclude.mjs'

describe('coverage gate', () => {
  it('excludes no legacy files', () => {
    expect(legacyExclude).toEqual([])
    expect(legacyExclude.length).toBe(0)
  })
})

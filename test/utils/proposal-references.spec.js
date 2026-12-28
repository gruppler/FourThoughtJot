import { describe, expect, it } from 'vitest'
import { carryReferences, sameValue } from 'src/utils/proposal-references.js'

describe('sameValue', () => {
  it('compares lists by what they hold', () => {
    expect(sameValue([1, 'a'], [1, 'a'])).toBe(true)
    expect(sameValue([1], ['1'])).toBe(false)
    expect(sameValue([1], undefined)).toBe(false)
    expect(sameValue('a', 'a')).toBe(true)
  })
})

describe('carryReferences', () => {
  it('follows a link to the stake it became', () => {
    expect(carryReferences([1, 'proposal:a', 2], [1, 40, 2], ['proposal:a', 2])).toEqual([40, 2])
    expect(carryReferences([1, 'proposal:a', 2], [1, 40, 2], [1])).toEqual([1])
  })

  it('drops a link whose proposal went, or became a stake already referred to', () => {
    expect(carryReferences([1, 'proposal:a'], [1], ['proposal:a'])).toEqual([])
    expect(carryReferences(['proposal:a', 5], [5], ['proposal:a', 5])).toEqual([5])
  })

  it('is null when the references were revised', () => {
    expect(carryReferences([1, 2], [2], [2])).toBeNull()
    expect(carryReferences([1], [1, 2], [1])).toBeNull()
  })
})

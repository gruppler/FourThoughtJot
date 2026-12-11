import { describe, expect, it } from 'vitest'
import { typeColor } from 'src/utils/type-color.js'

describe('typeColor', () => {
  it.each([
    ['statement', 'on-statement'],
    ['reflection', 'on-reflection'],
    ['prediction', 'on-prediction'],
    ['question', 'on-question']
  ])('colours %s with its contrast text', (type, textColor) => {
    expect(typeColor(type)).toEqual({ color: type, textColor })
  })

  it.each([undefined, null, '', 'opinion', 'constructor'])('falls back to primary for %j', (type) => {
    expect(typeColor(type)).toEqual({ color: 'primary', textColor: 'white' })
  })
})

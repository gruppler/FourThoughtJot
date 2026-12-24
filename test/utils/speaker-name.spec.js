import { describe, expect, it } from 'vitest'
import { distinctNames, speakerName } from 'src/utils/speaker-name.js'

describe('speakerName', () => {
  it.each([
    ['nurse [9b3b6ee6b545]', 'nurse'],
    ['Night nurse [0123456789ab]', 'Night nurse'],
    ['alice', 'alice'],
    ['Ana [work]', 'Ana [work]'],
    ['nurse [9b3b6ee6b545] two', 'nurse [9b3b6ee6b545] two'],
    [undefined, ''],
    [null, '']
  ])('%s → %s', (name, expected) => {
    expect(speakerName(name)).toBe(expected)
  })
})

describe('distinctNames', () => {
  it('keeps the whole name only where two speakers of one node would read the same', () => {
    expect(distinctNames([
      { name: 'nurse [aaaaaaaaaaaa]', node: 'home' },
      { name: 'nurse [bbbbbbbbbbbb]', node: 'home' },
      { name: 'nurse [cccccccccccc]', node: 'peer' },
      { name: 'coach [aaaaaaaaaaaa]', node: 'home' },
      { name: 'coach [aaaaaaaaaaaa]', node: 'home' }
    ])).toEqual(['nurse [aaaaaaaaaaaa]', 'nurse [bbbbbbbbbbbb]', 'nurse', 'coach', 'coach'])
  })
})

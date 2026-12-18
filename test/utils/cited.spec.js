import { describe, expect, it } from 'vitest'
import { citedIds } from 'src/utils/cited.js'

describe('citedIds', () => {
  it('leaves out the thought a reply answers, and repeats', () => {
    expect(citedIds({ reply_to: 217, references: [217, 3, '3', 'fourthought:stake:a'] })).toEqual([3, 'fourthought:stake:a'])
  })

  it('matches the reply across a number and its string', () => {
    expect(citedIds({ reply_to: '217', references: [217] })).toEqual([])
  })

  it('keeps every reference of a thought that starts a thread', () => {
    expect(citedIds({ reply_to: null, references: [1, 2] })).toEqual([1, 2])
    expect(citedIds({})).toEqual([])
  })
})

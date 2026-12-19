import { describe, expect, it } from 'vitest'
import { averageVote } from 'src/utils/average-vote.js'

describe('averageVote', () => {
  it("is Rhizome's average of the votes, without the original", () => {
    expect(averageVote({ aggregate: { verity: 0.7, valence: 0.4, count: 2 } })).toEqual({ verity: 0.7, valence: 0.4, votes: 2 })
  })

  it('is null without votes', () => {
    expect(averageVote({ aggregate: null })).toBeNull()
    expect(averageVote({ aggregate: { verity: 0.5, valence: 0, count: 0 } })).toBeNull()
  })

  it('leaves verity out of a question', () => {
    expect(averageVote({ aggregate: { verity: 0.7, valence: 0.4, count: 1 }, question: true })).toEqual({ verity: null, valence: 0.4, votes: 1 })
  })

  it('leaves out a score no vote gave', () => {
    expect(averageVote({ aggregate: { verity: null, valence: Number.NaN, count: 3 } })).toEqual({ verity: null, valence: null, votes: 3 })
  })
})

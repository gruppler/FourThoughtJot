import { describe, expect, it } from 'vitest'
import { isMultiSentence, sentences } from 'src/utils/sentences.js'

describe('sentences', () => {
  it('splits where Rhizome sees a new sentence', () => {
    expect(sentences('The river rose. Will it flood?  It might!')).toEqual(['The river rose.', 'Will it flood?', 'It might!'])
    expect(sentences('He said "stop." Then he left.')).toEqual(['He said "stop."', 'Then he left.'])
    expect(sentences('Done (mostly.) Next.')).toEqual(['Done (mostly.)', 'Next.'])
  })

  it('keeps abbreviations, initials, decimals and domains inside a sentence', () => {
    expect(sentences('Dr. Smith and Mrs. Jones met at 3.5 km from e.g. example.com today.')).toHaveLength(1)
    expect(sentences('J. R. Tolkien wrote it.')).toHaveLength(1)
    expect(isMultiSentence('A trailing stop. ')).toBe(false)
    expect(isMultiSentence('')).toBe(false)
  })

  it('counts a connected claim as one sentence', () => {
    expect(isMultiSentence('Rain fell, and the river rose; the town stayed dry.')).toBe(false)
    expect(isMultiSentence('Rain fell. The river rose.')).toBe(true)
  })

  it('finds no sentences in a missing text', () => {
    expect(sentences(null)).toEqual(sentences(''))
    expect(isMultiSentence(undefined)).toBe(false)
  })
})

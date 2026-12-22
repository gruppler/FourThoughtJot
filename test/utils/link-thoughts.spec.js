import { describe, expect, it } from 'vitest'
import { linkThoughts } from 'src/utils/link-thoughts.js'

const link = (id) => `[#${id}](/fourthought?thought=${id})`

describe('linkThoughts', () => {
  it('links each #number to its thought', () => {
    expect(linkThoughts('The case against #179 is (#211, verity 0.73).'))
      .toBe(`The case against ${link(179)} is (${link(211)}, verity 0.73).`)
    expect(linkThoughts('#5 opens it.')).toBe(`${link(5)} opens it.`)
  })

  it('links the numbers of thoughts named in words, shown with a hash', () => {
    expect(linkThoughts('The thread rooted in thought 227 builds.'))
      .toBe(`The thread rooted in thought ${link(227)} builds.`)
    expect(linkThoughts('Thoughts 12, 14 and #20 agree; stake 9 does not.'))
      .toBe(`Thoughts ${link(12)}, ${link(14)} and ${link(20)} agree; stake ${link(9)} does not.`)
    expect(linkThoughts('After #3 came thought 4.')).toBe(`After ${link(3)} came thought ${link(4)}.`)
  })

  it('reads missing text as empty', () => {
    expect(linkThoughts(undefined)).toBe('')
  })

  it('leaves code, existing links, headings, entities and other numbers alone', () => {
    const kept = 'See [thought 4](/fourthought?thought=4), `#7`, two thoughts, 30 thoughts, row 3, a&#39;b, /x#12 and c#3.\n```\nthought 8 #9\n```\n# 1 Heading'
    expect(linkThoughts(kept)).toBe(kept)
  })
})

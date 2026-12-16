import { describe, expect, it } from 'vitest'
import { unnumberThoughts } from 'src/utils/unnumber-thoughts.js'

const link = (label, id) => `[${label}](/fourthought?thought=${id})`

describe('unnumberThoughts', () => {
  it('turns a thought named by its number into a link without the number', () => {
    expect(unnumberThoughts('The thread rooted in thought 227 builds a coherent picture.'))
      .toBe(`The thread rooted in this ${link('thought', 227)} builds a coherent picture.`)
    expect(unnumberThoughts('As the thought #12 says, and (stake 9).'))
      .toBe(`As the ${link('thought', 12)} says, and (this ${link('stake', 9)}).`)
    expect(unnumberThoughts('Thought 5 opens it.')).toBe(`This ${link('thought', 5)} opens it.`)
  })

  it('names several as these thoughts, each linked', () => {
    expect(unnumberThoughts('Thoughts 12, 14 and 20 agree; thoughts #3 & #4 do not.'))
      
      .toBe(`These thoughts (${link('one', 12)}, ${link('two', 14)}, ${link('three', 20)}) agree; ` +
        `these thoughts (${link('one', 3)}, ${link('two', 4)}) do not.`)
  })

  it('leaves code, existing links and other numbers alone', () => {
    const kept = 'See [thought 4](/fourthought?thought=4), `thought 7`, two thoughts, 30 thoughts and row 3.\n```\nthought 8\n```'
    expect(unnumberThoughts(kept)).toBe(kept)
  })
})

import { describe, expect, it } from 'vitest'
import { REFERENCES_HEADING, splitReferences, withReferences } from 'src/utils/chat-references.js'

describe('chat references', () => {
  const refs = [
    { id: '12', peer_id: null, type: 'prediction', thought: 'The river will  flood.\nSoon.' },
    { id: 'fourthought:stake:peer.test:7', peer_id: 'peer-1', type: 'oracle', thought: 'It "rained" all week.' }
  ]

  it('lists the thoughts after the text, each with its link, type and text', () => {
    expect(withReferences('  What do these share?  ', refs)).toBe([
      'What do these share?',
      '',
      REFERENCES_HEADING,
      '- [#12](/fourthought?thought=12) (prediction): "The river will flood. Soon."',
      '- [#fourthought:stake:peer.test:7](/fourthought?thought=fourthought%3Astake%3Apeer.test%3A7&node=peer-1): "It ”rained” all week."'
    ].join('\n'))
    expect(withReferences('Just text.', [])).toBe('Just text.')
    expect(withReferences('x', [{ id: 1, thought: 'y'.repeat(600) }])).toMatch(/"y{499}…"$/)
  })

  it('treats missing text as empty', () => {
    expect(withReferences(undefined)).toBe('')
    expect(withReferences(null, [{ id: 3 }])).toBe(`\n\n${REFERENCES_HEADING}\n- [#3](/fourthought?thought=3): ""`)
    expect(splitReferences(undefined)).toEqual({ text: '', references: [] })
  })

  it('reads them back with their node and Jot route', () => {
    const { text, references } = splitReferences(withReferences('What do these share?', refs))
    expect(text).toBe('What do these share?')
    expect(references).toEqual([
      { id: '12', peer_id: null, type: 'prediction', thought: 'The river will flood. Soon.', route: '/t/12' },
      { id: 'fourthought:stake:peer.test:7', peer_id: 'peer-1', type: null, thought: 'It ”rained” all week.', route: '/t/fourthought%3Astake%3Apeer.test%3A7?peer=peer-1' }
    ])
  })

  it('says which stand for their whole thread, and reads that back', () => {
    const message = withReferences('What does it come to?', [{ ...refs[0], thread: true }, refs[1]])
    expect(message).toContain('\n- The whole thread of [#12](/fourthought?thought=12) (prediction): "The river')
    expect(splitReferences(message).references.map((r) => [r.id, r.thread])).toEqual([['12', true], ['fourthought:stake:peer.test:7', undefined]])
  })

  it('leaves a message without a well-formed list as it is', () => {
    expect(splitReferences('Hello')).toEqual({ text: 'Hello', references: [] })
    const odd = `Hi\n\n${REFERENCES_HEADING}\n- not a reference`
    expect(splitReferences(odd)).toEqual({ text: odd, references: [] })
    const outside = `Hi\n\n${REFERENCES_HEADING}\n- [#1](https://evil.test/x): "y"`
    expect(splitReferences(outside).references).toEqual([])
  })
})

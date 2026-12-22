import { describe, expect, it } from 'vitest'
import { hasMention, mentionLabel, mentionParts, mentionText, mentionsIn } from 'src/utils/mentions.js'

const names = { '951209158441570317': 'Ada' }
const nameOf = (id) => names[id] ?? null
const TEXT = 'between me, <@951209158441570317> and <@!317834161497047040>'

describe('mentions', () => {
  it('splits text around Discord user, role and channel mentions', () => {
    expect(mentionParts('<@&123456> in <#7654321>!')).toEqual([
      { mention: { id: '123456', kind: 'role', name: null } },
      { text: ' in ' },
      { mention: { id: '7654321', kind: 'channel', name: null } },
      { text: '!' }
    ])
  })

  it('names users it knows and marks the rest', () => {
    const parts = mentionParts(TEXT, nameOf)
    expect(parts.map((p) => p.text ?? mentionLabel(p.mention))).toEqual(['between me, ', '@Ada', ' and ', '@user'])
  })

  it('reads as plain text for previews', () => {
    expect(mentionText(TEXT, nameOf)).toBe('between me, @Ada and @user')
    expect(mentionText('no mentions <@x>', nameOf)).toBe('no mentions <@x>')
    expect(mentionText(null)).toBe('')
  })
})

describe('speaker mentions', () => {
  const alice = { node_id: 'rhizome:home', speaker_id: 'spk-alice', name: 'Alice' }
  const alan = { node_id: 'peer-1', speaker_id: 'src-alan', name: 'Al' }

  it('finds @name only as a whole name', () => {
    expect(hasMention('Ask @Alice.', 'Alice')).toBe(true)
    expect(hasMention('Ask @Alicesmith', 'Alice')).toBe(false)
    expect(hasMention('Ask Alice', 'Alice')).toBe(false)
    expect(hasMention('@Al and @Alice', 'Al')).toBe(true)
  })

  it('keeps each named speaker once, while the name is still written', () => {
    expect(mentionsIn('Hi @Alice', [alice, { ...alice, name: 'Alice' }, alan, { name: 'x' }])).toEqual([alice])
    expect(mentionsIn('Hi there', [alice])).toEqual([])
    expect(mentionsIn('@Alice', Array.from({ length: 30 }, (_, i) => ({ ...alice, speaker_id: `s${i}` })))).toHaveLength(20)
  })

  it('splits the text at each speaker, the longer name winning, beside Discord markup', () => {
    const parts = mentionParts('<@123456> @Alice and @Al, @Alicia', () => 'Dee', [alan, alice])
    expect(parts).toEqual([
      { mention: { id: '123456', kind: 'user', name: 'Dee' } },
      { text: ' ' },
      { mention: { kind: 'speaker', name: 'Alice', node_id: 'rhizome:home', speaker_id: 'spk-alice' } },
      { text: ' and ' },
      { mention: { kind: 'speaker', name: 'Al', node_id: 'peer-1', speaker_id: 'src-alan' } },
      { text: ', @Alicia' }
    ])
    expect(mentionLabel(parts[2].mention)).toBe('@Alice')
  })

  it('reads a missing text or list of speakers as empty', () => {
    expect(hasMention(null, 'Alice')).toBe(false)
    expect(mentionsIn('@Alice', 'not a list')).toEqual([])
    expect(mentionParts(undefined)).toEqual([])
  })

  it('starts with the speaker when the text opens with their name', () => {
    expect(mentionParts('@Alice first', undefined, [alice])).toEqual([
      { mention: { kind: 'speaker', name: 'Alice', node_id: 'rhizome:home', speaker_id: 'spk-alice' } },
      { text: ' first' }
    ])
  })

  it('leaves a Discord user unnamed when no names are known', () => {
    expect(mentionParts('<@123456>')).toEqual([{ mention: { id: '123456', kind: 'user', name: null } }])
  })

  it('labels channels, roles and users that have no name', () => {
    expect(mentionLabel({ kind: 'channel', name: null })).toBe('#channel')
    expect(mentionLabel({ kind: 'role', name: null })).toBe('@role')
    expect(mentionLabel({ kind: 'role', name: 'Mods' })).toBe('@Mods')
    expect(mentionLabel({ kind: 'user', name: null })).toBe('@user')
  })
})

import { describe, expect, it } from 'vitest'
import { commandQuery, matchCommands, promptKey } from 'src/utils/chat-commands.js'

const names = (list) => list.map((c) => c.name)

describe('chat commands', () => {
  it('reads a command being typed, and nothing once more follows', () => {
    expect(commandQuery('/')).toBe('')
    expect(commandQuery('/Sum')).toBe('sum')
    expect(commandQuery('/sum up')).toBeNull()
    expect(commandQuery('hello /sum')).toBeNull()
  })

  it('reads no command from missing text, and lists every open command for a missing query', () => {
    expect(commandQuery(undefined)).toBeNull()
    expect(names(matchCommands(undefined))).toEqual(names(matchCommands('')))
  })

  it('lists what this speaker may use, prefix matches first', () => {
    expect(names(matchCommands(''))).toEqual(['synthesize', 'challenge', 'connect', 'predict', 'protocol', 'clear'])
    expect(names(matchCommands('', { canStake: true, attached: 1 }))).toEqual(['synthesize', 'challenge', 'connect', 'predict', 'stake', 'protocol', 'integrate', 'clear'])
    expect(names(matchCommands('c'))).toEqual(['challenge', 'connect', 'clear', 'predict', 'protocol'])
    expect(names(matchCommands('zz'))).toEqual([])
  })

  it('words a prompt for attached thoughts or none', () => {
    const [synthesize] = matchCommands('synthesize')
    expect(promptKey(synthesize, false)).toBe('cmdSynthesize')
    expect(promptKey(synthesize, true)).toBe('cmdSynthesizeAttached')
    expect(promptKey(matchCommands('protocol')[0], true)).toBe('cmdProtocol')
  })
})

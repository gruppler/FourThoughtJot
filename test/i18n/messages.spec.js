import { describe, expect, it } from 'vitest'
import { createParser } from '@intlify/message-compiler'
import messages from 'src/i18n'

/**
 * The build compiles every message ahead of time, and one it cannot parse
 * stops the whole app from loading in development. A bare `@` (as in an
 * email address) reads as message syntax; write it as `{'@'}`.
 */
describe('i18n messages', () => {
  for (const [locale, table] of Object.entries(messages)) {
    it(`every ${locale} message parses`, () => {
      const broken = []
      // A module's text is nested under its id.
      const flat = Object.entries(table).flatMap(([key, value]) =>
        typeof value === 'object' ? Object.entries(value).map(([inner, text]) => [`${key}.${inner}`, text]) : [[key, value]])
      for (const [key, value] of flat) {
        if (typeof value !== 'string') continue
        const errors = []
        createParser({ onError: (err) => errors.push(err.message) }).parse(value)
        if (errors.length) broken.push(`${key}: ${errors.join('; ')}`)
      }
      expect(broken).toEqual([])
    })
  }
})

import { describe, expect, it } from 'vitest'
import ICONS from 'src/icons.js'
import { ALLOWED_TIERS, ALLOWED_TYPES } from 'src/constants/fourthought.js'

describe('icons', () => {
  it('has an icon for every type and tier', () => {
    for (const key of [...ALLOWED_TYPES, ...ALLOWED_TIERS]) {
      expect(ICONS[key], key).toMatch(/^mdi-/)
    }
  })

  it('maps every name to a Material Design Icon', () => {
    for (const [key, icon] of Object.entries(ICONS)) {
      expect(icon, key).toMatch(/^mdi-[a-z-]+$/)
    }
  })
})

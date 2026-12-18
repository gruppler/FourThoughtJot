import { describe, expect, it } from 'vitest'
import ICONS from 'src/icons.js'
import * as MDI from '@quasar/extras/mdi-v7'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ALLOWED_TIERS, ALLOWED_TYPES } from 'src/constants/fourthought.js'

describe('icons', () => {
  it('has an icon for every type and tier', () => {
    for (const key of [...ALLOWED_TYPES, ...ALLOWED_TIERS]) {
      expect(ICONS[key], key).toMatch(/^M/)
    }
  })

  it('maps every name to a Material Design Icon as an SVG path, so no icon font is needed', () => {
    const paths = new Set(Object.values(MDI))
    for (const [key, icon] of Object.entries(ICONS)) {
      expect(paths.has(icon), key).toBe(true)
    }
  })
  it('shows Admin and Iris with solid icons', () => {
    expect(ICONS.admin).toBe(MDI.mdiShieldAccount)
    expect(ICONS.chat).toBe(MDI.mdiCreation)
  })

  // The icon font is gone, so a class name like "mdi-plus" would show nothing.
  it('names no icon by its font class anywhere in the app', () => {
    const files = (dir) => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : /\.(vue|js)$/.test(name) ? [path] : []
    })
    const offenders = ['src', 'src-pwa'].flatMap(files).filter((file) => /["'`]mdi-[a-z]/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})

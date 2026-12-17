// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWED_TYPES } from 'src/constants/fourthought.js'
import { DARK_SURFACES, LIGHT_SURFACES, PRIMARY_INK_DARK, TYPE_HEX, TYPE_INK, contrast, onColor } from 'src/utils/type-color.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(ROOT, path), 'utf8')

const variables = Object.fromEntries(
  [...read('src/css/quasar.variables.scss').matchAll(/^\$([\w-]+):\s*(#[0-9a-f]{3,6});/gim)]
    .map(([, name, value]) => [name, value.toLowerCase()])
)

const APP = read('src/css/app.scss')
// A map's values, with `$variable` references resolved.
const scssMap = (name) => Object.fromEntries(
  [...APP.match(new RegExp(`\\$${name}:\\s*\\(([^;]*)\\);`))[1].matchAll(/"([\w-]+)":\s*(.+),$/gm)]
    .map(([, key, value]) => [key, value.trim().replace(/^\$([\w-]+)$/, (_, ref) => variables[ref])])
)
const onTypes = scssMap('on-types')
const inks = scssMap('type-inks')
const darkInks = scssMap('type-inks-dark')

const SOURCE_DIRS = ['src', 'src-bex', 'src-pwa']
// Build output, ignored by git.
const SKIPPED = new Set(['src-bex/www'])

function sourceFiles (dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((dirent) => {
    const path = `${dir}/${dirent.name}`
    if (SKIPPED.has(path)) return []
    if (dirent.isDirectory()) return sourceFiles(path)
    return /\.(js|vue|scss|sass|css|html|json|svg)$/.test(dirent.name) ? [path] : []
  })
}

describe('type theme sources', () => {
  it.each(ALLOWED_TYPES)('keeps TYPE_HEX.%s equal to its SCSS variable', (type) => {
    expect(TYPE_HEX[type]).toBe(variables[type])
  })

  it('covers exactly the allowed types', () => {
    expect(Object.keys(TYPE_HEX).sort()).toEqual([...ALLOWED_TYPES].sort())
  })

  it('makes the static primary colour the default type, statement', () => {
    expect(variables.primary).toBe(variables.statement)
  })

  it('gives the other accents the neutral blue-grey', () => {
    expect(variables.secondary).toBe('#78909c')
    expect(variables.accent).toBe('#78909c')
  })

  it.each(ALLOWED_TYPES)('puts the same text on %s in SCSS as onColor', (type) => {
    const expected = onColor(TYPE_HEX[type])
    expect(onTypes[type] === '#fff' ? '#ffffff' : onTypes[type]).toBe(expected)
  })

  it('puts the higher-contrast text on the neutral colour too', () => {
    expect(onTypes.secondary).toBe(onColor(variables.secondary))
  })

  it.each(ALLOWED_TYPES)('generates the %s ink classes from TYPE_INK and PRIMARY_INK_DARK', (type) => {
    expect(inks[type]).toBe(TYPE_INK[type])
    expect(darkInks[type]).toBe(PRIMARY_INK_DARK[type])
  })

  it('keeps the neutral inks at least 4.5:1 on their surfaces', () => {
    for (const surface of LIGHT_SURFACES) expect(contrast(inks.secondary, surface)).toBeGreaterThanOrEqual(4.5)
    for (const surface of DARK_SURFACES) expect(contrast(darkInks.secondary, surface)).toBeGreaterThanOrEqual(4.5)
  })

  it('defaults the primary ink to statement\'s, per theme', () => {
    expect(APP).toMatch(/:root \{[^}]*--jot-primary-ink: #\{map\.get\(\$type-inks, "statement"\)\};/)
    expect(APP).toMatch(/\.body--dark \{\s*--jot-primary-ink: #\{map\.get\(\$type-inks-dark, "statement"\)\};/)
    expect(APP).toMatch(/--jot-primary-ink: #\{map\.get\(\$type-inks, "statement"\)\};\s*--jot-inverse-ink: #\{map\.get\(\$type-inks-dark, "statement"\)\};/)
    expect(APP).toMatch(/\.body--dark \{\s*--jot-primary-ink: [^\n]*\s*--jot-inverse-ink: #\{map\.get\(\$type-inks, "statement"\)\};/)
  })

  it('edges unknown-type cards in the neutral colour', () => {
    expect(read('src/components/ThoughtCard.vue')).toMatch(/"secondary": \$secondary,/)
  })

  it('leaves no magenta in the sources', () => {
    const files = SOURCE_DIRS.flatMap(sourceFiles)
    expect(files.length).toBeGreaterThan(20)
    const offenders = files.filter((path) => /#(9c27b0|ab47bc)\b/i.test(read(path)))
    expect(offenders.map((path) => relative(ROOT, join(ROOT, path)))).toEqual([])
  })

  it("puts the undo toast's action on a theme's own surface, in the other theme's ink", () => {
    // Light theme: a dark toast, so its action takes a dark-theme ink; dark theme: the reverse.
    const toast = read('src/components/UndoToast.vue')
    expect(toast).toMatch(/\.undo-toast \{[^}]*background: #1d1d1d;/)
    expect(toast).toMatch(/\.body--dark \.undo-toast \{[^}]*background: #fff;/)
    expect(toast).toMatch(/\.undo-toast__action \{[^}]*color: var\(--jot-inverse-ink\);/)
    expect(DARK_SURFACES).toContain('#1d1d1d')
    expect(LIGHT_SURFACES).toContain('#ffffff')
    for (const type of ALLOWED_TYPES) {
      expect(contrast(PRIMARY_INK_DARK[type], '#1d1d1d')).toBeGreaterThanOrEqual(4.5)
      expect(contrast(TYPE_INK[type], '#ffffff')).toBeGreaterThanOrEqual(4.5)
    }
  })
})

// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWED_TYPES } from 'src/constants/fourthought.js'
import { TYPE_HEX, onColor } from 'src/utils/type-color.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(ROOT, path), 'utf8')

const variables = Object.fromEntries(
  [...read('src/css/quasar.variables.scss').matchAll(/^\$([\w-]+):\s*(#[0-9a-f]{3,6});/gim)]
    .map(([, name, value]) => [name, value.toLowerCase()])
)

const onTypes = Object.fromEntries(
  [...read('src/css/app.scss').match(/\$on-types:\s*\(([^;]*)\);/)[1].matchAll(/"([\w-]+)":\s*(.+),$/gm)]
    .map(([, name, value]) => [name, value.trim()])
)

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

  it('leaves no magenta in the sources', () => {
    const files = SOURCE_DIRS.flatMap(sourceFiles)
    expect(files.length).toBeGreaterThan(20)
    const offenders = files.filter((path) => /#(9c27b0|ab47bc)\b/i.test(read(path)))
    expect(offenders.map((path) => relative(ROOT, join(ROOT, path)))).toEqual([])
  })
})

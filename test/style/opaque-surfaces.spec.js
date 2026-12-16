import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The page's background texture never shows through content. A translucent
 * background (rgba/hsla with alpha, an 8-digit hex, `transparent`) paints
 * over whatever is behind it, which is the texture wherever the element sits
 * on the page itself. So content takes an opaque background (`--jot-surface`,
 * `--jot-surface-tint`, `--jot-surface-hover`), and a translucent one is
 * allowed only with a `translucent-ok: on <what>` note naming the opaque
 * surface it tints.
 */
const ROOT = join(__dirname, '../../src')
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? files(path) : /\.(vue|s?css)$/.test(name) ? [path] : []
})
const TRANSLUCENT = /\bbackground(-color)?\s*:[^;]*(rgba\(|hsla\(|#[0-9a-f]{8}\b|\btransparent\b)/i
const OPAQUE_ALPHA = /rgba\([^)]*,\s*1(\.0+)?\s*\)/i

describe('backgrounds over the page', () => {
  it('are opaque, or say what opaque surface they tint', () => {
    const offending = files(ROOT).flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, i, lines) =>
      TRANSLUCENT.test(line) && !OPAQUE_ALPHA.test(line) && !/translucent-ok:/.test(line + (lines[i - 1] ?? ''))
        ? [`${file.slice(ROOT.length + 1)}:${i + 1}: ${line.trim()}`]
        : []))
    expect(offending).toEqual([])
  })
})

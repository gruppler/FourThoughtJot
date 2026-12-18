// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ALLOWED_TYPES } from 'src/constants/fourthought.js'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

const variables = Object.fromEntries(
  [...read('src/css/quasar.variables.scss').matchAll(/^\$([\w-]+):\s*(#[0-9a-f]{6});/gim)]
    .map(([, name, value]) => [name, value])
)

const onTypes = Object.fromEntries(
  [...read('src/css/app.scss').match(/\$on-types:\s*\(([^;]*)\);/)[1].matchAll(/"([\w-]+)":\s*(.+),$/gm)]
    .map(([, name, value]) => [name, value.trim()])
)

const NEAR_BLACK = 'rgba(0, 0, 0, 0.87)'
const WHITE = '#fff'

function parse (color) {
  const rgba = color.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/)
  if (rgba) return { rgb: rgba.slice(1, 4).map(Number), alpha: Number(rgba[4]) }
  const hex = color.length === 4 ? color.replace(/[0-9a-f]/gi, (d) => d + d) : color
  return { rgb: [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), alpha: 1 }
}

function luminance (rgb) {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast of a (possibly translucent) text colour over an opaque background. */
function contrast (text, background) {
  const bg = parse(background).rgb
  const { rgb, alpha } = parse(text)
  const shown = rgb.map((c, i) => c * alpha + bg[i] * (1 - alpha))
  const [light, dark] = [luminance(shown), luminance(bg)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

describe('type colour contrast', () => {
  it('defines a colour and a text colour for every type', () => {
    for (const type of ALLOWED_TYPES) {
      expect(variables[type], type).toMatch(/^#[0-9a-f]{6}$/i)
      expect([NEAR_BLACK, WHITE], type).toContain(onTypes[type])
    }
  })

  // Segmented-toggle labels are 14px medium-weight text, so the normal-text minimum applies.
  it.each(ALLOWED_TYPES)('keeps %s text at least 4.5:1 against its colour', (type) => {
    expect(contrast(onTypes[type], variables[type])).toBeGreaterThanOrEqual(4.5)
  })

  it.each(ALLOWED_TYPES)('puts the higher-contrast of near-black and white on %s', (type) => {
    const best = contrast(NEAR_BLACK, variables[type]) >= contrast(WHITE, variables[type]) ? NEAR_BLACK : WHITE
    expect(onTypes[type]).toBe(best)
  })

  // Quasar's grey-7 and negative are too faint on the dark surface, so app.scss gives them lighter shades there.
  it.each(['grey-7', 'negative'])('keeps %s text at least 4.5:1 on the dark surface', (name) => {
    const rule = read('src/css/app.scss').match(new RegExp(`\\.body--dark \\.text-${name} \\{\\s*color: (#[0-9a-f]{6}) !important;`, 'i'))
    expect(rule, name).not.toBeNull()
    expect(contrast(rule[1], variables.dark)).toBeGreaterThanOrEqual(4.5)
  })

  it('computes WCAG contrast', () => {
    expect(contrast('#fff', '#000000')).toBeCloseTo(21, 5)
    expect(contrast('#000', '#777777')).toBeCloseTo(4.69, 2)
  })
})

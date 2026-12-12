import { describe, expect, it } from 'vitest'
import {
  DARK_SURFACES,
  LIGHT_SURFACES,
  NEAR_BLACK,
  TYPE_HEX,
  TYPE_INK,
  PRIMARY_INK_DARK,
  TYPE_INK_DARK,
  WHITE,
  contrast,
  onColor,
  primaryHex,
  primaryInk,
  typeColor
} from 'src/utils/type-color.js'

const TYPES = ['statement', 'reflection', 'prediction', 'question']
const UNKNOWN = [undefined, null, '', 'opinion', 'constructor']

describe('typeColor', () => {
  it.each([
    ['statement', 'on-statement'],
    ['reflection', 'on-reflection'],
    ['prediction', 'on-prediction'],
    ['question', 'on-question']
  ])('colours %s with its contrast text and ink', (type, textColor) => {
    expect(typeColor(type)).toEqual({ color: type, textColor, ink: `${type}-ink` })
  })

  it.each(UNKNOWN)('gives %j the neutral colour, not the selected type\'s', (type) => {
    expect(typeColor(type)).toEqual({ color: 'secondary', textColor: 'on-secondary', ink: 'secondary-ink' })
  })
})

describe('contrast', () => {
  it('computes WCAG contrast, compositing translucent text', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrast('#000000', '#777777')).toBeCloseTo(4.69, 2)
    expect(contrast('rgba(0, 0, 0, 0.87)', '#9ccc65')).toBeCloseTo(9.46, 2)
    expect(contrast('rgba(0, 0, 0, 0)', '#123456')).toBeCloseTo(1, 5)
  })
})

describe('onColor', () => {
  it.each([
    ['#9ccc65', NEAR_BLACK],
    ['#039be5', NEAR_BLACK],
    ['#fb8c00', NEAR_BLACK],
    ['#7e57c2', WHITE],
    ['#000000', WHITE],
    ['#ffffff', NEAR_BLACK]
  ])('puts the higher-contrast text on %s', (hex, text) => {
    expect(onColor(hex)).toBe(text)
  })
})

describe('primaryHex', () => {
  it.each(TYPES)('is the colour of %s', (type) => {
    expect(primaryHex(type)).toBe(TYPE_HEX[type])
  })

  it.each(UNKNOWN)('is statement for %j', (type) => {
    expect(primaryHex(type)).toBe(TYPE_HEX.statement)
  })
})

describe('primaryInk', () => {
  it.each(TYPES)('is the light ink of %s on the light theme', (type) => {
    expect(primaryInk(type, false)).toBe(TYPE_INK[type])
  })

  it.each([
    ['statement', '#9ccc65'],
    ['reflection', '#039be5'],
    ['prediction', '#fb8c00'],
    ['question', TYPE_INK_DARK.question]
  ])('is %s → %s on the dark theme', (type, ink) => {
    expect(primaryInk(type, true)).toBe(ink)
    expect(PRIMARY_INK_DARK[type]).toBe(ink)
  })

  it.each(TYPES)('uses the colour of %s on the dark theme only where it keeps 4.5:1 on every dark surface', (type) => {
    const fits = DARK_SURFACES.every((surface) => contrast(TYPE_HEX[type], surface) >= 4.5)
    expect(PRIMARY_INK_DARK[type]).toBe(fits ? TYPE_HEX[type] : TYPE_INK_DARK[type])
  })

  it.each(UNKNOWN)('counts %j as statement', (type) => {
    expect(primaryInk(type, false)).toBe(TYPE_INK.statement)
    expect(primaryInk(type, true)).toBe(TYPE_HEX.statement)
  })

  // Text in the primary colour on a surface is small, so the normal-text minimum applies.
  it.each(TYPES)('keeps %s ink at least 4.5:1 on every surface of its theme', (type) => {
    for (const surface of LIGHT_SURFACES) expect(contrast(primaryInk(type, false), surface)).toBeGreaterThanOrEqual(4.5)
    for (const surface of DARK_SURFACES) expect(contrast(primaryInk(type, true), surface)).toBeGreaterThanOrEqual(4.5)
  })
})

import { ALLOWED_TYPES } from 'src/constants/fourthought.js'

const FALLBACK = { color: 'primary', textColor: 'on-primary' }

/** Each type's colour; the same values as `$<type>` in quasar.variables.scss. */
export const TYPE_HEX = Object.freeze({
  statement: '#9ccc65',
  reflection: '#039be5',
  prediction: '#fb8c00',
  question: '#7e57c2'
})

/**
 * Each type's ink for text and icons on the light theme's white surfaces,
 * dark enough for 4.5:1. Material has no orange that dark, so prediction's
 * is the type colour's hue darkened.
 */
export const TYPE_INK = Object.freeze({
  statement: '#33691e',
  reflection: '#0277bd',
  prediction: '#b35c00',
  question: '#4527a0'
})

/** Lighter inks for the dark theme, used where a type colour itself falls under 4.5:1 there. */
export const TYPE_INK_DARK = Object.freeze({
  statement: '#aed581',
  reflection: '#4fc3f7',
  prediction: '#ffb74d',
  question: '#9575cd'
})

export const LIGHT_SURFACES = Object.freeze(['#ffffff'])
export const DARK_SURFACES = Object.freeze(['#121212', '#1d1d1d'])

export const NEAR_BLACK = 'rgba(0, 0, 0, 0.87)'
export const WHITE = '#ffffff'

function parse (color) {
  const rgba = color.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/)
  if (rgba) return { rgb: rgba.slice(1, 4).map(Number), alpha: Number(rgba[4]) }
  return { rgb: [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)), alpha: 1 }
}

function luminance (rgb) {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * WCAG contrast of `text` (`#rrggbb` or `rgba(...)`, composited when
 * translucent) over the opaque `#rrggbb` `background`.
 */
export function contrast (text, background) {
  const bg = parse(background).rgb
  const { rgb, alpha } = parse(text)
  const shown = rgb.map((c, i) => c * alpha + bg[i] * (1 - alpha))
  const [light, dark] = [luminance(shown), luminance(bg)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

/** Near-black or white, whichever contrasts more with the `#rrggbb` `hex`. */
export function onColor (hex) {
  return contrast(NEAR_BLACK, hex) >= contrast(WHITE, hex) ? NEAR_BLACK : WHITE
}

const known = (type) => (ALLOWED_TYPES.includes(type) ? type : 'statement')

/**
 * The colour for the primary colour drawn as text or an icon on the page:
 * the type's light ink, or on the dark theme its own colour where that keeps
 * 4.5:1 on every dark surface and its lighter ink where not. An unknown
 * type counts as statement.
 */
export function primaryInk (type, dark) {
  const name = known(type)
  if (!dark) return TYPE_INK[name]
  const hex = TYPE_HEX[name]
  return DARK_SURFACES.every((surface) => contrast(hex, surface) >= 4.5) ? hex : TYPE_INK_DARK[name]
}

/**
 * Quasar colour names for a thought type: its colour, and the text colour
 * that stays readable on it (`text-on-<type>` in app.scss). An unknown type
 * gets the primary colour.
 */
export function typeColor (type) {
  if (!ALLOWED_TYPES.includes(type)) return { ...FALLBACK }
  return { color: type, textColor: `on-${type}` }
}

/** The primary colour's hex for a type; an unknown type counts as statement. */
export const primaryHex = (type) => TYPE_HEX[known(type)]

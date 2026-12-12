import { ALLOWED_TYPES } from 'src/constants/fourthought.js'

const FALLBACK = { color: 'secondary', textColor: 'on-secondary', ink: 'secondary-ink' }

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

/** Lighter inks for the dark theme (Material 300), for type colours under 4.5:1 there. */
export const TYPE_INK_DARK = Object.freeze({
  statement: '#aed581',
  reflection: '#4fc3f7',
  prediction: '#ffb74d',
  question: '#9575cd'
})

/**
 * Each type's ink on the dark theme: its own colour where that keeps 4.5:1 on
 * every dark surface, else its `TYPE_INK_DARK`. Matches `$type-inks-dark`
 * in app.scss.
 */
export const PRIMARY_INK_DARK = Object.freeze({
  statement: TYPE_HEX.statement,
  reflection: TYPE_HEX.reflection,
  prediction: TYPE_HEX.prediction,
  question: TYPE_INK_DARK.question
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
 * `TYPE_INK` on the light theme, `PRIMARY_INK_DARK` on the dark one. An
 * unknown type counts as statement.
 */
export function primaryInk (type, dark) {
  const name = known(type)
  return dark ? PRIMARY_INK_DARK[name] : TYPE_INK[name]
}

/**
 * Quasar colour names for a thought type: its colour for fills, the text
 * colour that stays readable on it (`text-on-<type>`), and its ink for text,
 * icons and focus lines on the page (`text-<type>-ink`, per theme; both in
 * app.scss). An unknown type gets the neutral `secondary`, so it never looks
 * like the selected type.
 */
export function typeColor (type) {
  if (!ALLOWED_TYPES.includes(type)) return { ...FALLBACK }
  return { color: type, textColor: `on-${type}`, ink: `${type}-ink` }
}

/** The primary colour's hex for a type; an unknown type counts as statement. */
export const primaryHex = (type) => TYPE_HEX[known(type)]

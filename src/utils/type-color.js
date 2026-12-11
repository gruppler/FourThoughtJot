import { ALLOWED_TYPES } from 'src/constants/fourthought.js'

const FALLBACK = { color: 'primary', textColor: 'white' }

/**
 * Quasar colour names for a thought type: its colour, and the text colour
 * that stays readable on it (`text-on-<type>` in app.scss). An unknown type
 * gets the primary colour.
 */
export function typeColor (type) {
  if (!ALLOWED_TYPES.includes(type)) return { ...FALLBACK }
  return { color: type, textColor: `on-${type}` }
}

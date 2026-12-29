import { useI18n } from 'vue-i18n'
import { when } from './rules.js'

/** A trackable's name as words: `heartRate` is "Heart rate", `systolicBP` "Systolic BP". */
export function nameOf (tag) {
  const words = String(tag).replace(/[_-]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').trim().split(/\s+/)
    .map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()))
  return words.join(' ').replace(/^./, (c) => c.toUpperCase())
}

/** `nameOf` inside a sentence. */
export const innerName = (tag) => nameOf(tag).replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())

/** The tag for a `name` someone typed, such that `nameOf` reads as they wrote it: "Blood sugar" is `bloodSugar`. */
export function tagOf (name) {
  return (String(name).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).reduce((tag, word) => {
    const own = word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()
    if (!tag) return own
    // A capital marks where a word begins only after a small letter or a digit.
    return /[a-z\d]$/.test(tag) && /^[a-z]/i.test(own) ? tag + own[0].toUpperCase() + own.slice(1) : `${tag}_${own}`
  }, '')
}

// How strong a correlation is, by its size.
const STRENGTHS = [[0.7, 'strongly'], [0.4, 'clearly'], [0.2, 'weakly']]

/** Numbers, amounts, and dates as people read them, in the app's language. */
export function useWords () {
  const { t, locale } = useI18n()
  const number = (value) => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }).format(value)
  const amount = (value, unit) => (unit ? `${number(value)} ${unit}` : number(value))
  /** The day of an instant or a time stamp; without the year in this one. */
  function date (at) {
    const time = typeof at === 'number' ? at : when(at)
    if (Number.isNaN(time)) return ''
    const year = new Date(time).getFullYear() !== new Date().getFullYear()
    return new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }).format(time)
  }
  /** A prediction (`readPrediction`) as `{ action, outcome }`: "Fiber at 30 g" and "weight down about 2 lb". `unitOf` gives a tag's unit. */
  function predicted ({ action, amount: much, outcome, change }, unitOf) {
    const way = change > 0 ? 'health.up' : change < 0 ? 'health.down' : 'health.same'
    return {
      action: t('health.actionAt', { name: nameOf(action), amount: amount(much, unitOf(action)) }),
      outcome: t(way, { name: innerName(outcome), amount: amount(Math.abs(change), unitOf(outcome)) })
    }
  }
  /** A correlation of `r` between two things, in words. */
  function linked ([a, b], r) {
    const names = { a: nameOf(a), b: innerName(b), inner: innerName(a) }
    const strength = STRENGTHS.find(([least]) => Math.abs(r) >= least)
    if (!strength) return t('health.unlinked', names)
    return t(r > 0 ? 'health.together' : 'health.opposite', { ...names, how: t(`health.${strength[1]}`) })
  }
  return { t, number, amount, date, predicted, linked }
}

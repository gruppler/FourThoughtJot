/**
 * Sentences as Rhizome counts them when it refuses a stake of more than one
 * (`validate_stake_sentence` in fourthought_validation.py): a run of `.`, `!`
 * or `?`, optionally closing quotes or brackets, then whitespace and more
 * text. Common abbreviations, initials before a capitalised word and dots
 * inside a word (decimals, domains) are not sentence ends.
 */

const PROTECTED = '․' // a one-dot leader: same length, not a full stop

function protect (text) {
  return text
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e)\./gi, (m) => m.replaceAll('.', PROTECTED))
    .replace(/\b[A-Z]\.(?=\s+[A-Z]\w*\b)/g, (m) => m.replaceAll('.', PROTECTED))
    .replace(/(?<=\w)\.(?=\w)/g, PROTECTED)
}

/** The sentences of `text`, trimmed, in order; one (or none) when there is nothing to split. */
export function sentences (text) {
  const source = String(text ?? '')
  const masked = protect(source)
  const parts = []
  let start = 0
  for (const match of masked.matchAll(/[.!?]+["'’”)\]]*\s+(?=\S)/g)) {
    const end = match.index + match[0].length
    parts.push(source.slice(start, end))
    start = end
  }
  parts.push(source.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

/** Whether Rhizome would refuse `text` as more than one sentence. */
export const isMultiSentence = (text) => sentences(text).length > 1

/**
 * Iris's answers sometimes name a thought by its number ("the thread rooted
 * in thought 227"), which the reader sees nowhere. Such mentions become
 * links to the thought, without the number: "the thread rooted in [this
 * thought](…)"; several numbers become "these thoughts ([one](…), [two](…))".
 * Code and existing Markdown links are left as they are.
 */
// The FourThought link Rhizome itself uses, which Jot routes to the thread.
const thoughtLink = (id) => `/fourthought?thought=${encodeURIComponent(id)}`
const ORDINALS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const NUMBER = String.raw`#?\d+`
const MENTION = new RegExp(
  String.raw`\b(?:(the|a|this|that|these|those)\s+)?(thoughts?|stakes?)\s+(${NUMBER}(?:\s*(?:,\s*(?:and\s+)?|and\s+|&\s*)${NUMBER})*)\b`,
  'gi',
)
// Code fences, code spans and Markdown links, which are kept whole.
const KEEP = /```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[[^\]\n]*\]\([^)\n]*\)/g

function rewrite (prose) {
  return prose.replace(MENTION, (whole, article, noun, list) => {
    const ids = list.match(/\d+/g)
    // "Thought 5 opens it" starts a sentence: "This thought opens it".
    const opening = !article && /^[A-Z]/.test(noun)
    const word = noun.toLowerCase()
    const lead = (fallback) => article ? `${article} ` : `${opening ? fallback[0].toUpperCase() + fallback.slice(1) : fallback} `
    const shown = article ? noun : word
    if (ids.length === 1) return `${lead('this')}[${shown.replace(/s$/i, '')}](${thoughtLink(ids[0])})`
    const links = ids.map((id, i) => `[${ORDINALS[i] ?? i + 1}](${thoughtLink(id)})`).join(', ')
    return `${lead('these')}${shown.replace(/s?$/i, 's')} (${links})`
  })
}

export function unnumberThoughts (text) {
  const source = String(text ?? '')
  let out = ''
  let at = 0
  for (const kept of source.matchAll(KEEP)) {
    out += rewrite(source.slice(at, kept.index)) + kept[0]
    at = kept.index + kept[0].length
  }
  return out + rewrite(source.slice(at))
}

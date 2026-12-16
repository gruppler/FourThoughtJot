/**
 * Iris names thoughts by their numbers ("#179", "thought 227"). Each number
 * becomes a link to its thought, shown as "#179": "thought 227" reads
 * "thought [#227](…)", "thoughts 12 and 14" reads "thoughts [#12](…) and
 * [#14](…)". Code and existing Markdown links are left as they are.
 */
// The FourThought link Rhizome itself uses, which Jot routes to the thread.
export const thoughtLink = (id) => `/fourthought?thought=${encodeURIComponent(id)}`
const link = (id) => `[#${id}](${thoughtLink(id)})`
const NUMBER = String.raw`#?\d+`
const MENTION = new RegExp(
  String.raw`\b(thoughts?|stakes?)\s+(${NUMBER}(?:\s*(?:,\s*(?:and\s+)?|and\s+|&\s*)${NUMBER})*)\b`,
  'gi',
)
// "#179", not inside a word, a URL fragment or an HTML entity.
const HASHED = /(^|[^\w&/#])#(\d+)\b/g
// Code fences, code spans and Markdown links, which are kept whole.
const KEEP = /```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[[^\]\n]*\]\([^)\n]*\)/g

function rewrite (prose) {
  const parts = []
  let at = 0
  // Mentions first, so their numbers are linked once.
  for (const mention of prose.matchAll(MENTION)) {
    parts.push(prose.slice(at, mention.index).replace(HASHED, (_, before, id) => before + link(id)))
    parts.push(`${mention[1]} ${mention[2].replace(/#?(\d+)/g, (_, id) => link(id))}`)
    at = mention.index + mention[0].length
  }
  parts.push(prose.slice(at).replace(HASHED, (_, before, id) => before + link(id)))
  return parts.join('')
}

export function linkThoughts (text) {
  const source = String(text ?? '')
  let out = ''
  let at = 0
  for (const kept of source.matchAll(KEEP)) {
    out += rewrite(source.slice(at, kept.index)) + kept[0]
    at = kept.index + kept[0].length
  }
  return out + rewrite(source.slice(at))
}

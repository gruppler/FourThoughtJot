/**
 * The declarations of the first rule in `source` whose selector matches
 * `selector`, a RegExp anchored however the caller needs, without the opening
 * brace. Braces are balanced, so Sass interpolation such as `#{$value}` stays
 * inside the body. Returns null when no rule matches.
 */
export function ruleBody (source, selector) {
  const match = new RegExp(`${selector.source}\\s*\\{`, selector.flags).exec(source)
  if (!match) return null
  const start = match.index + match[0].length
  let depth = 1
  let i = start
  for (; i < source.length && depth; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') depth--
  }
  return depth ? null : source.slice(start, i - 1)
}

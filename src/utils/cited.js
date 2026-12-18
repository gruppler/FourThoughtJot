/**
 * The thoughts `entry` cites, each once, leaving out the thought it replies
 * to: a reply shows its parent as its parent, so citing it as well only
 * repeats it. Iris sometimes names the parent in both fields.
 */
export function citedIds (entry) {
  const parent = entry?.reply_to == null ? null : String(entry.reply_to)
  const seen = new Set(parent === null ? [] : [parent])
  return (entry?.references ?? []).filter((id) => {
    const key = String(id)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

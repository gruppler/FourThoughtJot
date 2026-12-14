/**
 * The bottom edge of a sticky bar once stuck: its sticky offset plus its
 * height. What sits above it is hidden, so it marks the top of the view.
 */
export function barBottom (el) {
  if (!el) return 0
  return (parseFloat(getComputedStyle(el).top) || 0) + el.offsetHeight
}

/**
 * The place to keep in a list of thoughts (`items`, in document order): the
 * first whose top shows below `top`, and how far below it is. Its own height
 * then does not matter, so a vote or reply form open in a thought above, and
 * shut on return, cannot shift it. When no thought starts in view (one taller
 * than the screen), the one under the top edge is used instead.
 * Returns `{ ids, offset }`, `ids` holding it and the next `fallbacks`, or null.
 */
export function anchorOf (items, top, idOf, fallbacks = 4) {
  let first = items.findIndex((el) => el.getBoundingClientRect().top >= top - 1)
  if (first < 0) first = items.findIndex((el) => el.getBoundingClientRect().bottom > top)
  if (first < 0) return null
  return {
    ids: items.slice(first, first + 1 + fallbacks).map(idOf),
    offset: items[first].getBoundingClientRect().top - top
  }
}

/** The page offset that puts `anchor` back where it was below `top`, or null when none of its thoughts is shown. */
export function scrollFor (anchor, items, top, idOf) {
  const el = anchor.ids.map((id) => items.find((item) => idOf(item) === id)).find(Boolean)
  if (!el) return null
  return window.scrollY + el.getBoundingClientRect().top - top - anchor.offset
}

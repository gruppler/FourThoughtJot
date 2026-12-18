/** The SVG path a rendered QIcon draws (`el` a test-utils wrapper or an element), to compare with src/icons.js. */
export function iconPath (el) {
  const node = el?.element ?? el
  const path = node?.matches?.('path') ? node : node?.querySelector?.('path')
  return path?.getAttribute('d') ?? null
}

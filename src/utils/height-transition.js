const MS = 220
const EASE = 'cubic-bezier(0.25, 0.8, 0.5, 1)'
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** How long a transition here takes, for work that waits until it ends. */
export const SETTLE_MS = MS + 20

/**
 * Opens `el` from nothing to its height, or folds it back to nothing, so what
 * follows slides rather than jumps. Padding, border and the gap before it go
 * with the height, or they would be left over and drop out in one frame.
 * Without Web Animations, or with reduced motion, it simply appears or goes.
 * For a JavaScript `<transition>`.
 */
function animateHeight (el, opening, done) {
  if (typeof el.animate !== 'function' || reducedMotion()) return done()
  const style = getComputedStyle(el)
  const gap = el.parentElement ? parseFloat(getComputedStyle(el.parentElement).rowGap) || 0 : 0
  const open = {
    height: `${opening ? el.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth) : el.offsetHeight}px`,
    paddingTop: style.paddingTop,
    paddingBottom: style.paddingBottom,
    borderTopWidth: style.borderTopWidth,
    borderBottomWidth: style.borderBottomWidth,
    marginTop: style.marginTop,
    marginBottom: style.marginBottom,
    opacity: 1
  }
  const shut = { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', marginTop: `${-gap}px`, marginBottom: '0px', opacity: 0 }
  el.style.overflow = 'hidden'
  const animation = el.animate(opening ? [shut, open] : [open, shut], { duration: MS, easing: EASE, fill: 'forwards' })
  let ended = false
  animation.onfinish = animation.oncancel = () => {
    if (ended) return
    ended = true
    el.style.overflow = ''
    done()
    // An opened element drops the held frame and takes its own layout again;
    // a leaving one keeps it until Vue removes it, so it never flashes back.
    if (opening) animation.cancel()
  }
}

/**
 * Eases `el` from `from` pixels tall to the height it has now, fading its
 * new content in: for content swapped in place, such as a thought that
 * opens for editing while another folds to a strip. `fade: false` keeps the
 * content as it is, for the same content shown longer or shorter.
 */
export function resizeFrom (el, from, { fade = true } = {}) {
  const to = el.offsetHeight
  if (Math.abs(to - from) < 1 || typeof el.animate !== 'function' || reducedMotion()) return
  el.style.overflow = 'hidden'
  const animation = el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: MS, easing: EASE })
  if (fade) for (const child of el.children) child.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MS, easing: EASE })
  animation.onfinish = animation.oncancel = () => { el.style.overflow = '' }
}

/**
 * Eases `el` from the size `from` (`{ width, height }`, as measured before a
 * change) to the size it has now, fading its new content in: for a message
 * that turns into a form, and back.
 */
export function reshapeFrom (el, from) {
  if (!el || !from || typeof el.animate !== 'function' || reducedMotion()) return
  const to = { width: el.offsetWidth, height: el.offsetHeight }
  if (Math.abs(to.width - from.width) < 1 && Math.abs(to.height - from.height) < 1) return
  el.style.overflow = 'hidden'
  const animation = el.animate([
    { width: `${from.width}px`, height: `${from.height}px` },
    { width: `${to.width}px`, height: `${to.height}px` }
  ], { duration: MS, easing: EASE })
  for (const child of el.children) child.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MS, easing: EASE })
  animation.onfinish = animation.oncancel = () => { el.style.overflow = '' }
}

export const growIn = (el, done) => animateHeight(el, true, done)
export const foldAway = (el, done) => animateHeight(el, false, done)

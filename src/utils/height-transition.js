const MS = 220
const EASE = 'cubic-bezier(0.25, 0.8, 0.5, 1)'
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Opens `el` from nothing to its height, or folds it back to nothing, so what
 * follows slides rather than jumps. Without Web Animations, or with reduced
 * motion, it simply appears or goes. For a JavaScript `<transition>`.
 */
function animateHeight (el, from, to, done) {
  if (typeof el.animate !== 'function' || reducedMotion()) return done()
  el.style.overflow = 'hidden'
  const animation = el.animate(
    [
      { height: `${from}px`, opacity: from ? 1 : 0 },
      { height: `${to}px`, opacity: to ? 1 : 0 }
    ],
    { duration: MS, easing: EASE }
  )
  animation.onfinish = animation.oncancel = () => {
    el.style.overflow = ''
    done()
  }
}

/**
 * Eases `el` from `from` pixels tall to the height it has now, fading its
 * new content in: for content swapped in place, such as a thought that
 * opens for editing while another folds to a strip.
 */
export function resizeFrom (el, from) {
  const to = el.offsetHeight
  if (Math.abs(to - from) < 1 || typeof el.animate !== 'function' || reducedMotion()) return
  el.style.overflow = 'hidden'
  const animation = el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: MS, easing: EASE })
  for (const child of el.children) child.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: MS, easing: EASE })
  animation.onfinish = animation.oncancel = () => { el.style.overflow = '' }
}

export const growIn = (el, done) => animateHeight(el, 0, el.scrollHeight, done)
export const foldAway = (el, done) => animateHeight(el, el.offsetHeight, 0, done)

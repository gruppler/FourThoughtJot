import { onBeforeUnmount, ref } from 'vue'

// How long a finger rests on a link before its thought shows.
export const PRESS_MS = 450
// How long a pointer may be off the link (crossing to the preview) before it goes.
export const LEAVE_MS = 200
const WIDTH = 420
const GAP = 6

// A FourThought link's thought, from the route safeMarkdown gives it (`/t/<id>?peer=<peer>`).
export function thoughtOfRoute (route) {
  const match = /^\/t\/([^?]+)(?:\?(.*))?$/.exec(route ?? '')
  if (!match) return null
  const peer = new URLSearchParams(match[2] ?? '').get('peer')
  return { id: decodeURIComponent(match[1]), peer }
}

/**
 * A thought linked in some text, shown beside its link while a pointer rests
 * on it (and on what is shown), or while a finger presses it (above the
 * link, where the finger does not hide it). Bind the
 * handlers on the text's container; `swallowClick(event)` says whether a
 * click ends a press that showed a thought, and so should not follow it.
 */
export function useThoughtPeek () {
  const peek = ref(null)
  let leaveTimer = null
  let pressTimer = null
  let touchedAt = 0
  let pressed = false

  const linkOf = (event) => event.target?.closest?.('a[data-route]') ?? null

  // `above`: over the link rather than under it, clear of a finger pressing it.
  function show (link, { above = false } = {}) {
    const route = link.getAttribute('data-route')
    const thought = thoughtOfRoute(route)
    if (!thought) return
    if (peek.value?.route === route) return
    const rect = link.getBoundingClientRect()
    const viewWidth = globalThis.innerWidth || 1024
    const viewHeight = globalThis.innerHeight || 768
    const width = Math.min(WIDTH, viewWidth - 16)
    const left = Math.max(8, Math.min(rect.left, viewWidth - width - 8))
    const roomAbove = rect.top > 160
    const below = above ? !roomAbove : rect.bottom + GAP + 160 < viewHeight || rect.top < viewHeight / 2
    peek.value = {
      ...thought,
      route,
      style: {
        left: `${left}px`,
        width: `${width}px`,
        ...(below ? { top: `${rect.bottom + GAP}px` } : { bottom: `${viewHeight - rect.top + GAP}px` }),
      },
    }
  }
  function hide () {
    clearTimeout(leaveTimer)
    peek.value = null
  }

  // A mouse resting on a link; the mouse events a tap makes are not that.
  function over (event) {
    const link = linkOf(event)
    if (!link || Date.now() - touchedAt < 1000) return
    clearTimeout(leaveTimer)
    show(link)
  }
  function out (event) {
    if (!linkOf(event) || !peek.value) return
    clearTimeout(leaveTimer)
    leaveTimer = setTimeout(hide, LEAVE_MS)
  }
  // The pointer crossing from the link onto what it shows keeps it.
  const stay = () => clearTimeout(leaveTimer)
  const leave = () => {
    clearTimeout(leaveTimer)
    leaveTimer = setTimeout(hide, LEAVE_MS)
  }

  function pressStart (event) {
    touchedAt = Date.now()
    pressed = false
    const link = linkOf(event)
    clearTimeout(pressTimer)
    if (!link) return
    pressTimer = setTimeout(() => {
      pressed = true
      show(link, { above: true })
    }, PRESS_MS)
  }
  function pressEnd () {
    touchedAt = Date.now()
    clearTimeout(pressTimer)
    if (pressed) hide()
  }
  function pressCancel () {
    clearTimeout(pressTimer)
    if (pressed) hide()
  }
  // A long press would otherwise also open the browser's link menu.
  function menu (event) {
    if (linkOf(event)) event.preventDefault()
  }
  function swallowClick (event) {
    if (!pressed) return false
    pressed = false
    event.preventDefault()
    return true
  }

  onBeforeUnmount(() => {
    clearTimeout(leaveTimer)
    clearTimeout(pressTimer)
  })

  return { peek, over, out, stay, leave, hide, pressStart, pressEnd, pressCancel, menu, swallowClick }
}

import { marked } from 'marked'
import DOMPurify from 'dompurify'

/**
 * The Jot route of a Rhizome FourThought link (`/fourthought?thought=<id>`,
 * with `&node=<peer>` for a peer's thought), or null for any other link.
 * Rhizome's links drop the `fourthought:stake:` prefix from portable stake
 * ids (`<uuid>` or `<uuid>:<row>`); like Rhizome's own page, it is put back.
 */
const STAKE_PREFIX = 'fourthought:stake:'
const BARE_STAKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?::[1-9][0-9]*)?$/i

export function thoughtRoute (href) {
  let url
  try {
    url = new URL(href, 'http://rhizome.invalid')
  } catch {
    return null
  }
  if (url.origin !== 'http://rhizome.invalid' || url.pathname !== '/fourthought') return null
  let id = url.searchParams.get('thought')
  if (!id) return null
  if (BARE_STAKE.test(id)) id = STAKE_PREFIX + id
  const peer = url.searchParams.get('node')
  return `/t/${encodeURIComponent(id)}${peer ? `?peer=${encodeURIComponent(peer)}` : ''}`
}

let purifier = null

const escape = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// Bound to the window on first use: a DOMPurify made before there is a
// window does not sanitise at all.
function purify () {
  if (purifier) return purifier
  purifier = DOMPurify(globalThis.window)
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName !== 'A' || !node.hasAttribute('href')) return
    const route = thoughtRoute(node.getAttribute('href'))
    if (route) {
      node.setAttribute('data-route', route)
      node.removeAttribute('target')
      return
    }
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  })
  return purifier
}

/**
 * `text` as sanitised HTML from Markdown (GitHub flavour, line breaks kept).
 * Links to FourThought thoughts carry their Jot route in `data-route`; every
 * other link opens in a new tab. Where DOMPurify cannot run, the text is
 * escaped instead.
 */
export function safeMarkdown (text) {
  const source = String(text ?? '')
  const sanitizer = purify()
  // Without a working sanitiser the text is shown as written, never as HTML.
  if (!sanitizer.isSupported) return `<p>${escape(source)}</p>`
  const html = marked.parse(source, { gfm: true, breaks: true, async: false })
  return sanitizer.sanitize(html, { USE_PROFILES: { html: true } })
}

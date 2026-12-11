import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useComposerStore } from 'src/stores/composer.js'
import { useSessionStore } from 'src/stores/session.js'
import { parseReference } from 'src/services/rhizome/stake.js'

export const COMPOSE_PATH = '/compose'

const PREFILL_KEYS = ['text', 'title', 'ref', 'reply']

const first = (value) => (Array.isArray(value) ? value[0] : value)

/** Whether `text` is an http(s) URL. */
export function isWebUrl (text) {
  if (!/^https?:\/\//i.test(text ?? '')) return false
  try {
    new URL(text)
    return true
  } catch {
    return false
  }
}

/** Appends `url` to the draft's thought on its own line; it is the whole thought when that is empty. */
export function appendWebUrl (composer, url) {
  const thought = composer.draft.thought
  composer.update({ thought: thought ? `${thought}\n${url}` : url })
}

/**
 * The open state of the feed's compose dialog. `/compose` is its deep link
 * (the PWA share target, the extension's Open Jot link, bookmarks): arriving
 * there opens the dialog, and closing it replaces the route with `/`.
 * Leaving `/compose` by other means, such as browser Back, closes it.
 *
 * On arrival, `?text`, `?ref` (a thought id or thread URL) and `?reply` (a
 * thought id) prefill the draft once, then leave the URL so a reload does
 * not apply them again. `?title` comes from the Web Share Target and becomes
 * the thought only when there is no `?text`. A `?ref` that is not a thought
 * but an http(s) URL (a shared web page) is appended to the thought on its
 * own line.
 */
export function useComposeDialog () {
  const route = useRoute()
  const router = useRouter()
  const composer = useComposerStore()
  const session = useSessionStore()
  const open = ref(false)

  async function prefill () {
    const query = route.query
    if (!PREFILL_KEYS.some((key) => key in query)) return
    await composer.load()
    const text = first(query.text) || first(query.title)
    if (text) composer.update({ thought: text })
    const refText = first(query.ref)
    const ref = parseReference(refText, session.nodeUrl)
    if (ref !== null) composer.addReference({ id: ref })
    else if (isWebUrl(refText)) appendWebUrl(composer, refText)
    const reply = parseReference(first(query.reply), session.nodeUrl)
    if (reply !== null) composer.setReplyTarget({ id: reply })
    const rest = Object.fromEntries(Object.entries(query).filter(([key]) => !PREFILL_KEYS.includes(key)))
    await router.replace({ path: route.path, query: rest, hash: route.hash })
  }

  function arrive () {
    if (route.path !== COMPOSE_PATH) return
    open.value = true
    return prefill()
  }

  onMounted(arrive)
  watch(() => route.path, (path, from) => {
    if (from === COMPOSE_PATH) open.value = false
    return arrive()
  })

  /** Opens or closes the dialog; closing leaves the deep link for the feed. */
  function setOpen (value) {
    open.value = value
    if (!value && route.path === COMPOSE_PATH) return router.replace('/')
  }

  return { open, setOpen }
}

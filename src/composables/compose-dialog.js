import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useComposerStore } from 'src/stores/composer.js'
import { useSessionStore } from 'src/stores/session.js'
import { parseReference } from 'src/services/rhizome/stake.js'
import { useRouteDialog } from 'src/composables/route-dialog.js'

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

/** The hash that opens the compose dialog over the feed. */
export const COMPOSE_HASH = '#compose'

/**
 * The open state of the feed's compose dialog, kept in the URL hash
 * (`#compose`) like every dialog (`useRouteDialog`), so opening it is a
 * history entry and browser Back closes it. `/compose` is its deep link
 * (the PWA share target, the extension's Open Jot link, bookmarks):
 * arriving there applies any prefill, then replaces the route with the feed
 * and `#compose`, keeping the rest of the query (the feed's filters).
 *
 * The prefill: `?text`, `?ref` (a thought id or thread URL) and `?reply` (a
 * thought id) fill the draft once. `?title` comes from the Web Share Target
 * and becomes the thought only when there is no `?text`. A `?ref` that is
 * not a thought but an http(s) URL (a shared web page) is appended to the
 * thought on its own line.
 */
export function useComposeDialog () {
  const route = useRoute()
  const router = useRouter()
  const composer = useComposerStore()
  const session = useSessionStore()
  const dialog = useRouteDialog('compose')
  // Closed on the deep link before it became `#compose` (the draft loads first).
  const closedEarly = ref(false)
  const open = computed(() => route.path === COMPOSE_PATH ? !closedEarly.value || dialog.open.value : dialog.open.value)

  async function arrive () {
    if (route.path !== COMPOSE_PATH) return
    closedEarly.value = false
    const query = route.query
    if (PREFILL_KEYS.some((key) => key in query)) {
      await composer.load()
      const text = first(query.text) || first(query.title)
      if (text) composer.update({ thought: text })
      const refText = first(query.ref)
      const ref = parseReference(refText, session.nodeUrl)
      if (ref !== null) composer.addReference({ id: ref })
      else if (isWebUrl(refText)) appendWebUrl(composer, refText)
      const reply = parseReference(first(query.reply), session.nodeUrl)
      if (reply !== null) composer.setReplyTarget({ id: reply })
    }
    const rest = Object.fromEntries(Object.entries(query).filter(([key]) => !PREFILL_KEYS.includes(key)))
    await router.replace({ path: '/', query: rest, hash: closedEarly.value ? '' : COMPOSE_HASH })
  }

  onMounted(arrive)
  watch(() => route.path, arrive)

  function setOpen (value) {
    if (!value && route.path === COMPOSE_PATH) {
      closedEarly.value = true
      return
    }
    return dialog.setOpen(value)
  }

  return { open, setOpen }
}

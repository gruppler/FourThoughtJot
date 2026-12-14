import { computed, nextTick, ref } from 'vue'
import { useMentionableStore } from 'src/stores/mentionable.js'

// `@` and the name typed so far, at the caret: after the start, a space or an opening bracket.
const TYPED = /(?:^|[\s([{"'])@([^\s@]{0,40})$/u

/**
 * The `@` picker of a thought field. `field()` is the textarea, `text()` the
 * thought, `pick(mention, text)` puts a chosen speaker in. `enabled()` says
 * whether the node takes mentions. `update()` after each edit or caret move
 * opens it while `@name` is being typed; `keydown(event)` moves through it,
 * picks with Enter or Tab, and closes with Escape. The caret ends after the
 * inserted `@name `.
 */
export function useMentionPicker ({ field, text, pick, enabled = () => true }) {
  const speakers = useMentionableStore()
  const query = ref(null)
  const start = ref(0)
  const active = ref(0)
  const failed = ref(false)

  const options = computed(() => (query.value === null ? [] : speakers.matching(query.value)))
  const open = computed(() => query.value !== null && (options.value.length > 0 || !speakers.loaded || failed.value))

  function close () {
    query.value = null
  }

  function update () {
    const el = field()
    if (!el || !enabled() || el.selectionStart !== el.selectionEnd) return close()
    const caret = el.selectionStart
    const typed = TYPED.exec(String(text() ?? '').slice(0, caret))
    if (!typed) return close()
    if (query.value !== typed[1]) active.value = 0
    query.value = typed[1]
    start.value = caret - typed[1].length - 1
    failed.value = false
    speakers.load().catch(() => {
      failed.value = true
    })
  }

  async function choose (speaker) {
    const el = field()
    const value = String(text() ?? '')
    const end = el ? el.selectionStart : value.length
    const inserted = `@${speaker.name} `
    const next = value.slice(0, start.value) + inserted + value.slice(end).replace(/^ /, '')
    close()
    pick({ node_id: speaker.node_id, speaker_id: speaker.speaker_id, name: speaker.name }, next)
    await nextTick()
    const caret = start.value + inserted.length
    el?.focus()
    el?.setSelectionRange(caret, caret)
  }

  /** Handles the picker's keys while it shows choices; returns whether it took the key. */
  function keydown (event) {
    if (!open.value || !options.value.length) {
      if (open.value && event.key === 'Escape') {
        event.preventDefault()
        close()
        return true
      }
      return false
    }
    const count = options.value.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    } else if ((event.key === 'Enter' && !event.ctrlKey && !event.metaKey) || event.key === 'Tab') {
      choose(options.value[Math.min(active.value, count - 1)])
    } else if (event.key === 'Escape') {
      close()
    } else {
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  return { open, options, active, failed, loading: computed(() => !speakers.loaded && !failed.value), update, keydown, choose, close }
}

import { computed, onScopeDispose, ref, watch } from 'vue'
import { useSessionStore } from 'src/stores/session.js'
import { holdUpdate } from 'src/services/app-update.js'

const PREFIX = 'fourthought-transcript:'
// A browser ends a recognition in silence, or after a while; it starts again this much later.
const AGAIN_MS = 250
/** How long Stop waits for the browser's last words. Not every browser says when it has ended. */
export const STOP_WAIT_MS = 1500

const recognizer = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition

/** Whether this browser can turn speech into text on the device itself; it needs a secure page for the microphone. */
export function canRecord () {
  const Recognition = recognizer()
  return Boolean(globalThis.isSecureContext && Recognition && 'processLocally' in Recognition.prototype && typeof Recognition.available === 'function')
}

/**
 * Turns speech into text on this device, never through a server. `state`:
 *
 * - `idle`;
 * - `needs-pack`: the language must be downloaded first (`install()`);
 * - `starting` (also while downloading), `recording`, `saving`;
 * - `draft`: words not saved yet, kept in this tab through a refresh.
 *
 * Where the browser can't do that, `start()` goes straight to an empty draft,
 * and `writing` is true: the speaker types, or dictates with their keyboard.
 *
 * `words` are those recognised so far. `stop()` ends the recording, whether or
 * not the browser says it has, and saves its words with `save(text)`, which resolves whether they were; `keep()`
 * tries that again and `discard()` drops them. `place` names whose draft it is,
 * where there is more than one conversation. `problem` is an i18n key, or
 * null.
 */
export function useRecorder ({ save, place = '', lang = globalThis.navigator.language || 'en-US' }) {
  const session = useSessionStore()
  const state = ref('idle')
  const words = ref('')
  const problem = ref(null)
  const writing = ref(false)
  const options = { langs: [lang], processLocally: true }
  let engine = null
  let again = null
  let ending = null
  // What is settled of the words; the rest may still change.
  let settled = ''
  let rest = ''
  let stopping = false

  const key = () => `${PREFIX}${place && `${place}:`}${session.nodeUrl}\n${session.speakerId}`
  function keepDraft (text) {
    try {
      if (text) globalThis.sessionStorage.setItem(key(), text)
      else globalThis.sessionStorage.removeItem(key())
    } catch {}
  }
  // Recording, or with words not saved, a reload for a new version waits.
  const unsaved = computed(() => (writing.value && state.value === 'draft' ? Boolean(words.value.trim()) : !['idle', 'needs-pack'].includes(state.value)))
  watch(unsaved, (now) => holdUpdate('chat-recording', now), { flush: 'sync' })

  function release () {
    clearTimeout(again)
    clearTimeout(ending)
    again = ending = null
    if (engine) {
      engine.onend = engine.onresult = engine.onerror = null
      engine.abort()
    }
    engine = null
  }

  /** Saves the words, or leaves them as a draft. */
  async function keep () {
    const text = words.value.trim()
    if (!text) {
      discard()
      problem.value = 'recordingEmpty'
      return
    }
    state.value = 'saving'
    if (await save(text)) discard()
    else state.value = 'draft'
  }

  function discard () {
    release()
    settled = rest = ''
    words.value = ''
    problem.value = null
    writing.value = false
    keepDraft('')
    state.value = 'idle'
  }

  /** Leaves the words to the speaker's keyboard. */
  function write () {
    release()
    writing.value = true
    state.value = 'draft'
  }

  /** Takes the words that might still have changed as they are: no more will come of them. */
  function settle () {
    if (rest.trim()) settled += `${rest.trim()}\n`
    rest = ''
    words.value = settled
  }

  function finish () {
    release()
    settle()
    // One that broke off is kept to look over, not sent on.
    if (stopping) keep()
    else state.value = settled ? 'draft' : 'idle'
  }

  function listen () {
    const Recognition = recognizer()
    engine = new Recognition()
    Object.assign(engine, { processLocally: true, lang, continuous: true, interimResults: true })
    let failed = false
    engine.onresult = (event) => {
      rest = ''
      for (const result of [...event.results].slice(event.resultIndex)) {
        if (result.isFinal) settled += `${result[0].transcript.trim()}\n`
        else rest += result[0].transcript
      }
      words.value = settled + rest
      keepDraft(words.value)
    }
    engine.onerror = ({ error }) => {
      if (error === 'no-speech') return
      failed = true
      problem.value = error === 'not-allowed' ? 'recordingNotAllowed' : 'recordingStopped'
    }
    engine.onend = () => {
      settle()
      if (stopping || failed) return finish()
      again = setTimeout(() => {
        again = null
        try {
          engine.start()
        } catch {
          problem.value = 'recordingStopped'
          finish()
        }
      }, AGAIN_MS)
    }
    engine.start()
    state.value = 'recording'
  }

  /** Starts recording, or asks for the language pack it needs (`needs-pack`), or has the speaker write. */
  async function start () {
    problem.value = null
    stopping = false
    settled = rest = ''
    words.value = ''
    if (!canRecord()) return write()
    state.value = 'starting'
    try {
      const found = await recognizer().available(options)
      if (state.value !== 'starting') return
      if (found === 'available') listen()
      else if (found === 'unavailable') throw new Error(found)
      else state.value = 'needs-pack'
    } catch {
      write()
    }
  }

  /** Downloads the language pack, then records; without it, the speaker writes. */
  async function install () {
    state.value = 'starting'
    let installed = false
    try { installed = await recognizer().install(options) } catch {}
    if (state.value !== 'starting') return
    if (installed) await start()
    else {
      write()
      problem.value = 'recordingPackFailed'
    }
  }

  function stop () {
    stopping = true
    state.value = 'saving'
    // Between two recognitions there is none to end.
    if (again) return finish()
    ending = setTimeout(finish, STOP_WAIT_MS)
    engine.stop()
  }

  /** The speaker's own changes to a draft. */
  function edit (text) {
    words.value = text
    keepDraft(text)
  }

  // Words left by a page that closed before they were saved, once it is known
  // whose they are; those of another speaker go from the page, not the tab.
  watch(() => (session.speakerId ? key() : null), (mine) => {
    release()
    problem.value = null
    writing.value = false
    let left = null
    try { left = mine && globalThis.sessionStorage.getItem(mine) } catch {}
    words.value = left || ''
    state.value = left ? 'draft' : 'idle'
  }, { immediate: true, flush: 'sync' })

  onScopeDispose(() => {
    release()
    holdUpdate('chat-recording', false)
  })

  return { state, words, problem, writing, busy: computed(() => ['starting', 'saving'].includes(state.value)), start, install, stop, keep, edit, discard }
}

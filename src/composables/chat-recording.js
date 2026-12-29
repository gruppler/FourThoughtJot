import { computed } from 'vue'
import { useConversation } from 'src/composables/conversation.js'
import { useRecorder } from 'src/composables/recorder.js'
import { useSessionStore } from 'src/stores/session.js'

/**
 * Recording what the speaker says to the agent whose conversation is provided
 * above: its words are saved as a document, which
 * `review(document)` then has the agent propose thoughts from. `ready()`, when
 * given, resolves whether they can be saved now; the words stay a draft while
 * not. `place` keeps the drafts of one conversation from another.
 * `offered` is whether the speaker can record here at all.
 */
export function useChatRecording ({ review, ready = null, place = '' }) {
  const { chat, documents } = useConversation()
  const session = useSessionStore()
  async function save (text) {
    if (ready && !(await ready())) return false
    const name = `Transcript-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`
    const [saved] = await documents.add([new File([text], name, { type: 'text/plain' })])
    if (!saved) return false
    review(saved)
    return true
  }
  const recorder = useRecorder({ save, place })
  return {
    recorder,
    offered: computed(() => Boolean(documents.available && session.canStake)),
    blocked: computed(() => recorder.state.value === 'idle' && chat.running)
  }
}

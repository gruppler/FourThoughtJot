import { inject, provide } from 'vue'
import { useIrisName } from 'src/composables/iris-name.js'
import { useChatStore } from 'src/stores/chat.js'
import { useChatDocumentsStore } from 'src/stores/chat-documents.js'

const CONVERSATION = Symbol('conversation')

/**
 * Whose conversation the chat's parts below this component show:
 * `{ chat, documents, name, features }`, its stores (`createChatStore`,
 * `createDocumentsStore`), the agent's name as a ref, and what its message box
 * offers: `{ commands, references }`, the slash commands and pointing a
 * message at a thought. With `setAside`, a proposal is put away here
 * ("Not now") rather than discarded on the server, which cannot.
 */
export function provideConversation (conversation) {
  provide(CONVERSATION, conversation)
  return conversation
}

/** The conversation provided above, or the one with the node's own agent, Iris. */
export const useConversation = () => inject(CONVERSATION, () => ({
  chat: useChatStore(),
  documents: useChatDocumentsStore(),
  name: useIrisName(),
  features: { commands: true, references: true }
}), true)

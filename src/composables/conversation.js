import { inject, provide } from 'vue'
import { useIrisName } from 'src/composables/iris-name.js'
import { CHAT_COMMANDS } from 'src/utils/chat-commands.js'
import { useChatStore } from 'src/stores/chat.js'
import { useChatDocumentsStore } from 'src/stores/chat-documents.js'

const CONVERSATION = Symbol('conversation')

/**
 * Whose conversation the chat's parts below this component show:
 * `{ chat, documents, events, name, features, draft }`, its stores (`createChatStore`,
 * `createDocumentsStore`, and `createEventsStore` where not the node's own), the agent's name as a ref, and what its message box
 * offers: `{ commands, references }`, its slash commands (as `CHAT_COMMANDS`)
 * and pointing a message at a thought. With `setAside`, a proposal is put away here
 * ("Not now") rather than discarded on the server, which cannot. `draft` is a
 * ref of what is being written, for a conversation with another field for it;
 * without one, the page keeps its own.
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
  features: { commands: CHAT_COMMANDS, references: true }
}), true)

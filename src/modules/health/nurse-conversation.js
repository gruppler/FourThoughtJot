import { onMounted, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { provideConversation } from 'src/composables/conversation.js'
import { NURSE_COMMANDS } from './nurse-commands.js'
import { useHealthStore } from './stores/health.js'
import { useNurseDocumentsStore, useNurseEventsStore, useNurseStore } from './stores/nurse.js'

/** Names what is kept for the conversation with the Nurse, apart from Iris's. */
export const NURSE_PLACE = 'health-nurse'

/** Makes the chat's parts below this page the Nurse's: its proposals, documents, and name. Returns its chat store. */
export function useNurseConversation () {
  const chat = useNurseStore()
  provideConversation({
    chat,
    documents: useNurseDocumentsStore(),
    events: useNurseEventsStore(),
    name: ref(useI18n().t('health.nurse')),
    // The same as in the field on the Health page.
    draft: toRef(useHealthStore(), 'draft'),
    features: { commands: NURSE_COMMANDS, references: true, setAside: true }
  })
  return chat
}

/** The Health store, read when the page opens; `fresh` reads it again even where another page has. */
export function useHealthPage ({ fresh = false } = {}) {
  const health = useHealthStore()
  const nurse = useNurseStore()
  onMounted(() => { if (fresh || !health.sections.state) health.loadAll() })
  // One approved here is recorded: show it.
  watch(() => nurse.proposals.length, (now, before) => { if (now < before && health.sections.state) health.recorded() })
  return health
}

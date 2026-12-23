<template>
  <chat-conversation :title="t('askIris', { name: irisName })" :allowed="session.canChat" />
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { useSessionStore } from "stores/session";
import ChatConversation, { threadPrompt } from "components/ChatConversation.vue";

export { threadPrompt };

/** Chat with the node's agent, Iris. Needs `access.use_agents`. */
export default defineComponent({
  name: "ChatPage",
  components: { ChatConversation },
  setup() {
    return { t: useI18n().t, irisName: useIrisName(), session: useSessionStore() };
  },
});
</script>

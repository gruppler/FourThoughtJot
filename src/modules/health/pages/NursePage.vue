<template>
  <chat-conversation :title="t('health.nurse')" :allowed="health.inference?.available !== false" :place-key="NURSE_PLACE">
    <template #empty>{{ t("health.intro") }}</template>
    <template #not-allowed><agents-unavailable /></template>
    <template #proposal="{ proposal, indent }">
      <reading-proposal v-if="proposal.kind === 'trackable'" :proposal="proposal" v-bind="indent" />
      <stake-proposal v-else :proposal="proposal" v-bind="indent" />
    </template>
    <template #proposals-extra><set-aside-undo class="q-mt-sm" /></template>
  </chat-conversation>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ChatConversation from "components/ChatConversation.vue";
import StakeProposal from "components/StakeProposal.vue";
import AgentsUnavailable from "../components/AgentsUnavailable.vue";
import ReadingProposal from "../components/ReadingProposal.vue";
import SetAsideUndo from "../components/SetAsideUndo.vue";
import { NURSE_PLACE, useHealthPage, useNurseConversation } from "../nurse-conversation.js";

/** The conversation with the Nurse, and what it proposes to record. */
export default defineComponent({
  name: "NursePage",
  components: { AgentsUnavailable, ChatConversation, ReadingProposal, SetAsideUndo, StakeProposal },
  setup() {
    useNurseConversation();
    return { NURSE_PLACE, t: useI18n().t, health: useHealthPage() };
  },
});
</script>

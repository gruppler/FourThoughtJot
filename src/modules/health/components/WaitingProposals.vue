<template>
  <health-section data-test="waiting" :title="t('health.waiting')" :show="nurse.proposals.length > 0">
    <template v-for="{ proposal } in nurse.proposalTree" :key="proposal.id">
      <reading-proposal v-if="proposal.kind === 'trackable'" :proposal="proposal" />
      <stake-proposal v-else :proposal="proposal" />
    </template>
  </health-section>
  <div class="waiting-proposals__toast"><set-aside-undo /></div>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import StakeProposal from "components/StakeProposal.vue";
import { usePageVisibility } from "src/composables/page-visibility.js";
import { useNurseStore } from "../stores/nurse.js";
import HealthSection from "./HealthSection.vue";
import ReadingProposal from "./ReadingProposal.vue";
import SetAsideUndo from "./SetAsideUndo.vue";

/** What the Nurse proposed and the person has not decided on, below `useNurseConversation`. */
export default defineComponent({
  name: "WaitingProposals",
  components: { HealthSection, ReadingProposal, SetAsideUndo, StakeProposal },
  setup() {
    const nurse = useNurseStore();
    // One staked or put away on another device meanwhile goes here too.
    usePageVisibility({ shown: () => nurse.loadProposals() });
    return { t: useI18n().t, nurse };
  },
});
</script>

<style scoped>
.waiting-proposals__toast {
  position: fixed;
  left: 50%;
  bottom: calc(var(--jot-footer-height, 0px) + 16px);
  z-index: 3;
  width: min(420px, calc(100vw - 32px));
  transform: translateX(-50%);
}
</style>

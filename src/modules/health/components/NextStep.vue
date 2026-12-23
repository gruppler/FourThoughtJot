<template>
  <health-section data-test="next" :title="t('health.whatsNext')" :show="Boolean(step) || told.length > 0">
    <q-card flat bordered>
      <q-card-section class="jot-stack next-step">
        <agent-run v-for="agent in told" :key="agent" :agent="agent" />
        <agent-run v-if="step?.kind === 'run'" :agent="step.agent" />
        <template v-else-if="step">
          <div data-test="next-text">{{ text }}</div>
          <q-input
            v-if="step.kind === 'story'"
            v-model="notes"
            data-test="next-notes"
            autogrow
            outlined
            :label="t('health.background')"
            :hint="t('health.backgroundHint')"
          />
          <q-btn
            data-test="next-action"
            class="jot-action jot-h44 self-start"
            unelevated
            no-caps
            color="primary"
            text-color="on-primary"
            :label="t(`health.${action.label}`)"
            :to="action.to"
            @click="action.run?.()"
          />
        </template>
      </q-card-section>
    </q-card>
  </health-section>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useHold } from "../hold.js";
import { runNews } from "../run-news.js";
import { useHealthStore } from "../stores/health.js";
import AgentRun from "./AgentRun.vue";
import HealthSection from "./HealthSection.vue";

/** The one thing worth doing next (`nextStep`), and how the last run ended. Only a tap starts a run. */
export default defineComponent({
  name: "NextStep",
  components: { AgentRun, HealthSection },
  setup() {
    const { t } = useI18n();
    const health = useHealthStore();
    const notes = ref("");
    useHold(() => notes.value.trim());
    const ACTIONS = {
      draft: { text: "nextDraft", label: "review", to: "/health/story" },
      doctor: { text: "nextDoctor", label: "askDoctor", run: () => health.startRun("doctor") },
      "doctor-again": { text: "nextDoctorAgain", label: "askDoctorAgain", run: () => health.startRun("doctor") },
      story: { text: "nextStory", label: "writeStory", run: () => health.startRun("specialist", { mode: "balanced", ...(notes.value.trim() ? { notes: notes.value.trim() } : {}) }) },
      "story-again": { text: "nextStoryAgain", label: "updateStory", to: "/health/story" },
    };
    // What needs an agent is no next step while none can work.
    const step = computed(() => {
      const next = health.next;
      return next && (["draft", "run"].includes(next.kind) || health.canRun) ? next : null;
    });
    const action = computed(() => ACTIONS[step.value?.kind] ?? {});
    const text = computed(() => (action.value.text ? t(`health.${action.value.text}`, { days: step.value.days }) : ""));
    const told = computed(() => ["doctor", "specialist"].filter((agent) => runNews(agent, health.runs[agent])));
    return { t, step, action, text, told, notes };
  },
});
</script>

<style scoped>
.next-step {
  gap: 12px;
}
</style>

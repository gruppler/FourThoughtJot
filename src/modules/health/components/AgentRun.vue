<template>
  <div v-if="run?.busy" data-test="agent-working" class="row items-center no-wrap agent-run" role="status">
    <q-spinner size="22px" color="primary" />
    <div class="col">
      <div>{{ t(`health.${agent}Working`) }}</div>
      <div v-if="run.steps.length" class="text-caption text-grey-7">{{ t("health.steps", { n: run.steps.length }, run.steps.length) }}</div>
    </div>
    <q-btn data-test="agent-stop" class="jot-h44" flat no-caps :label="t('health.stop')" :disable="!run.id" @click="health.stopRun(agent)" />
  </div>
  <div v-else-if="news" data-test="agent-news" class="row items-center no-wrap agent-run" :role="run.error ? 'alert' : 'status'">
    <div class="col jot-selectable" :class="{ 'text-negative': run.error }">{{ news }}</div>
    <q-btn v-if="agent === 'doctor' && run.outcome === 'done' && !here" data-test="agent-read" class="jot-h44" flat no-caps color="primary" :label="t('health.readIt')" to="/health/reports" @click="health.clearRun(agent)" />
    <q-btn class="jot-square44" flat round :icon="icons.close" :aria-label="t('Close')" @click="health.clearRun(agent)" />
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { runNews } from "../run-news.js";
import { unanswered, useHealthStore } from "../stores/health.js";

/** How the Doctor's or the Specialist's run is going, with Stop, and then how it ended, until closed. `here` is on the page that shows what it made. */
export default defineComponent({
  name: "AgentRun",
  props: {
    agent: { type: String, required: true },
    here: { type: Boolean, default: false },
  },
  setup(props) {
    const { t } = useI18n();
    const health = useHealthStore();
    const run = computed(() => health.runs[props.agent] ?? null);
    const news = computed(() => {
      const key = runNews(props.agent, run.value);
      if (!key) return "";
      const { error } = run.value;
      return t(`health.${key}`, { reason: unanswered(error) ? t("health.unreachable") : error?.message ?? "" });
    });
    return { t, icons: ICONS, health, run, news };
  },
});
</script>

<style scoped>
.agent-run {
  gap: 12px;
}
</style>

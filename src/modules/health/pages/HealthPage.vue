<template>
  <q-page class="health-page q-pa-md jot-stack">
    <div class="row items-center no-wrap">
      <h1 class="col text-h5 q-ma-none">{{ t("health.title") }}</h1>
      <q-btn data-test="health-settings" class="jot-square44" flat round :icon="icons.settings" :aria-label="t('health.settings')" to="/health/settings">
        <q-tooltip>{{ t("health.settings") }}</q-tooltip>
      </q-btn>
    </div>

    <q-banner v-if="health.refused" data-test="refused" rounded class="health-page__banner" role="alert">
      <div class="text-weight-medium">{{ t("health.refused") }}</div>
      <div class="jot-selectable">{{ health.refused }}</div>
    </q-banner>

    <template v-else>
      <q-banner v-if="health.unreachable" data-test="unreachable" rounded class="health-page__banner" role="alert">
        {{ t(offline() ? "health.offline" : "health.unreachable") }}
        <template #action>
          <q-btn class="jot-h44" data-test="unreachable-retry" flat no-caps color="primary" :label="t('Retry')" @click="health.loadAll()" />
        </template>
      </q-banner>

      <q-skeleton v-if="!health.inference && !health.unreachable && !health.sections.state?.error" type="rect" height="120px" class="health-page__skeleton" />
      <health-section :title="t('health.title')" :needs="['state']" />
      <template v-if="health.inference">
        <tell-nurse v-if="health.canRun" :suggest="early" :intro="starting" />
        <agents-unavailable v-else />
      </template>

      <waiting-proposals />

      <health-section v-if="health.canRun" data-test="starting" :title="t('health.trackSomething')" :show="starting">
        <q-card flat bordered>
          <q-card-section class="health-page__fields">
            <reading-field v-for="tag in FIRST" :key="tag" :tag="tag" />
          </q-card-section>
        </q-card>
      </health-section>

      <report-questions />
      <prediction-checks />
      <next-step />

      <health-section data-test="trends" :title="t('health.trends')" :needs="['definitions', 'readings']" :show="health.tracked.length > 0">
        <template v-if="health.tracked.length > SHOWN" #action>
          <q-btn data-test="trends-all" class="jot-h44" flat no-caps color="primary" :label="t('health.allTrends')" to="/health/trends" />
        </template>
        <trend-grid :trends="health.tracked.slice(0, SHOWN)" />
      </health-section>

      <health-section data-test="report" :title="t('health.latestReport')" :needs="['reports']" :show="Boolean(report)">
        <template #action>
          <q-btn data-test="report-open" class="jot-h44" flat no-caps color="primary" :label="t('health.readIt')" to="/health/reports" />
        </template>
        <health-excerpt :text="report" />
      </health-section>

      <health-section data-test="story" :title="t('health.storySoFar')" :needs="['story']" :show="Boolean(story)">
        <template #action>
          <q-btn data-test="story-open" class="jot-h44" flat no-caps color="primary" :label="t('health.readIt')" to="/health/story" />
        </template>
        <health-excerpt :text="story" />
      </health-section>

      <lately-thoughts />
    </template>
  </q-page>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import AgentsUnavailable from "../components/AgentsUnavailable.vue";
import HealthExcerpt from "../components/HealthExcerpt.vue";
import HealthSection from "../components/HealthSection.vue";
import LatelyThoughts from "../components/LatelyThoughts.vue";
import NextStep from "../components/NextStep.vue";
import PredictionChecks from "../components/PredictionChecks.vue";
import ReadingField from "../components/ReadingField.vue";
import ReportQuestions from "../components/ReportQuestions.vue";
import TellNurse from "../components/TellNurse.vue";
import TrendGrid from "../components/TrendGrid.vue";
import WaitingProposals from "../components/WaitingProposals.vue";
import { useHealthPage, useNurseConversation } from "../nurse-conversation.js";
import { dayOf } from "../rules.js";

// Offered before anything is recorded, and how many days the suggestions stay.
const FIRST = ["mood", "stress", "weight", "heartRate"];
const EARLY_DAYS = 3;
const SHOWN = 6;

/**
 * The person's health, one column with the next useful thing first. A
 * section is there only while it has something to show, so a first visit is
 * the field for the Nurse and a few things to track. Opening it reads, and
 * never has an agent work.
 */
export default defineComponent({
  name: "HealthPage",
  components: { AgentsUnavailable, HealthExcerpt, HealthSection, LatelyThoughts, NextStep, PredictionChecks, ReadingField, ReportQuestions, TellNurse, TrendGrid, WaitingProposals },
  setup() {
    const health = useHealthPage({ fresh: true });
    const nurse = useNurseConversation();

    const known = computed(() => ["readings", "lately", "reports"].every((name) => health.data(name)));
    const early = computed(() => known.value && new Set(health.records.map(dayOf)).size < EARLY_DAYS);
    // Decided once: the other fields stay, with what is typed in them, when the first is saved.
    const starting = ref(false);
    watch(known, (now) => {
      if (now && !health.records.length && !health.data("reports").list.length && !nurse.proposals.length) starting.value = true;
    }, { immediate: true });

    const report = computed(() => health.data("reports")?.latest?.report.context_summary ?? "");
    const story = computed(() => health.data("story")?.active?.case_study ?? "");

    return { t: useI18n().t, icons: ICONS, FIRST, SHOWN, health, report, story, early, starting, offline: () => globalThis.navigator?.onLine === false };
  },
});
</script>

<style scoped>
.health-page {
  gap: 20px;
  max-width: 720px;
  margin: 0 auto;
}
.health-page__banner {
  border: 1px solid rgba(127, 127, 127, 0.3);
  background: var(--jot-surface);
}
.health-page__skeleton {
  border-radius: 8px;
}
.health-page__fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr));
  gap: 12px 20px;
}
</style>

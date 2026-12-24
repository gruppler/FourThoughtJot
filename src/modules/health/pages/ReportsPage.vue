<template>
  <q-page class="health-reports q-pa-md jot-stack">
    <health-back />
    <h1 class="text-h5 q-ma-none">{{ t("health.reports") }}</h1>
    <health-section :title="t('health.reports')" :needs="['reports']" />

    <q-card v-if="health.runs.doctor?.busy || runNews('doctor', health.runs.doctor)" flat bordered>
      <q-card-section><agent-run agent="doctor" here /></q-card-section>
    </q-card>

    <div v-if="reports && !reports.list.length" data-test="no-reports">{{ t("health.noReports") }}</div>
    <div v-if="reports" class="row items-center health-reports__bar">
      <q-select
        v-if="reports.list.length > 1"
        data-test="report-menu"
        class="col health-reports__menu"
        outlined
        dense
        emit-value
        map-options
        :label="t('health.reportFrom')"
        :model-value="chosen"
        :options="reports.list.map((r) => ({ value: r.filename, label: stamped(r.timestamp) }))"
        @update:model-value="choose"
      />
      <q-btn
        v-if="health.canRun && !health.runs.doctor?.busy"
        data-test="ask-doctor"
        class="jot-h44"
        outline
        no-caps
        color="primary"
        :label="t(reports.list.length ? 'health.askDoctorAgain' : 'health.askDoctor')"
        @click="health.startRun('doctor')"
      />
    </div>

    <q-skeleton v-if="loading" type="rect" height="240px" />
    <div v-if="failed" data-test="report-error" class="health-reports__note text-negative jot-selectable" role="alert">{{ failed }}</div>

    <template v-if="shown">
      <div v-if="unsaved" data-test="unsaved" class="health-reports__note row items-center no-wrap" role="alert">
        <div class="col">
          {{ t("health.notSaved") }}
          <div v-if="retryError" class="text-negative text-caption jot-selectable">{{ retryError }}</div>
        </div>
        <q-btn data-test="retry-saving" class="jot-h44" flat no-caps color="primary" :label="t('health.retrySaving')" :loading="retrying" @click="retry" />
      </div>

      <q-card flat bordered>
        <q-card-section class="jot-stack">
          <div data-test="report-date" class="text-caption text-grey-7">{{ stamped(shown.metadata?.timestamp) }}</div>
          <health-prose data-test="report-summary" :text="shown.report.context_summary ?? ''" />
        </q-card-section>
      </q-card>

      <health-section v-for="part in parts" :key="part.title" :data-test="part.test" :title="part.title" :show="part.items.length > 0">
        <q-list bordered separator class="health-reports__list">
          <q-expansion-item v-for="(item, i) in part.items" :key="i" :label="item.text" :caption="item.caption" :disable="!item.reasoning">
            <health-prose class="q-px-md q-pb-md" :text="item.reasoning" />
          </q-expansion-item>
        </q-list>
      </health-section>
    </template>
  </q-page>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { useHealthApi } from "../api.js";
import AgentRun from "../components/AgentRun.vue";
import HealthBack from "../components/HealthBack.vue";
import HealthProse from "../components/HealthProse.vue";
import HealthSection from "../components/HealthSection.vue";
import { useHealthPage } from "../nurse-conversation.js";
import { readCorrelation, readPrediction, when } from "../rules.js";
import { runNews } from "../run-news.js";
import { nameOf, useWords } from "../words.js";

/** The Doctor's reports: the latest, or the one chosen, in words. */
export default defineComponent({
  name: "ReportsPage",
  components: { AgentRun, HealthBack, HealthProse, HealthSection },
  setup() {
    const { t, date, predicted, linked } = useWords();
    const { locale } = useI18n();
    const route = useRoute();
    const router = useRouter();
    const health = useHealthPage();

    const reports = computed(() => health.data("reports"));
    const latest = computed(() => reports.value?.latest ?? null);
    const chosen = computed(() => String(route.query.report ?? "") || latest.value?.filename || null);
    const older = ref(null);
    const failed = ref("");
    const loading = ref(false);
    const choose = (filename) => router.replace({ query: filename === latest.value?.filename ? {} : { report: filename } });
    let turn = 0;
    async function read() {
      const mine = ++turn;
      failed.value = "";
      older.value = null;
      loading.value = false;
      if (!latest.value || chosen.value === latest.value.filename) return;
      loading.value = true;
      try {
        const got = await useHealthApi().report(chosen.value);
        if (mine === turn) older.value = got;
      } catch (err) {
        if (mine === turn) failed.value = err.message;
      } finally {
        if (mine === turn) loading.value = false;
      }
    }
    watch([chosen, latest], read, { immediate: true });
    const shown = computed(() => (chosen.value === latest.value?.filename ? latest.value : older.value));

    const unitOf = (tag) => health.definition(tag)?.unit;
    const parts = computed(() => {
      const { predictions = [], statements = [], questions = [] } = shown.value?.report ?? {};
      const made = shown.value?.metadata?.timestamp;
      return [
        {
          test: "report-predictions",
          title: t("health.expects"),
          items: predictions.map((p) => ({ ...p, read: readPrediction({ ...p, type: "prediction", timestamp: made }) })).filter((p) => p.read)
            .map((p) => ({ text: t("health.arrow", predicted(p.read, unitOf)), caption: t("health.by", { date: date(p.read.due) }), reasoning: p.reasoning ?? "" })),
        },
        {
          test: "report-links",
          title: t("health.links"),
          items: statements.map(readCorrelation).filter(Boolean).map((c) => ({ text: linked(c.tags, c.r), reasoning: c.reasoning })),
        },
        {
          test: "report-questions",
          title: t("health.asks"),
          items: questions.filter((q) => typeof q.tag === "string").map((q) => ({ text: nameOf(q.tag), reasoning: q.reasoning ?? "" })),
        },
      ];
    });

    const unsaved = computed(() => ["failed", "pending"].includes(shown.value?.persistence?.status) && !health.runs.doctor?.busy);
    const retrying = ref(false);
    const retryError = ref("");
    async function retry() {
      retrying.value = true;
      retryError.value = "";
      try {
        await health.retryReport(shown.value.filename);
        await read();
      } catch (err) {
        retryError.value = err.message;
      } finally {
        retrying.value = false;
      }
    }

    /** A report's day and time, as there can be several in a day. */
    function stamped(stamp) {
      const time = when(stamp);
      return Number.isNaN(time) ? "" : new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }).format(time);
    }

    return { t, health, runNews, reports, chosen, choose, loading, failed, shown, parts, unsaved, retrying, retryError, retry, stamped };
  },
});
</script>

<style scoped>
.health-reports {
  max-width: var(--jot-column);
  margin: 0 auto;
}
.health-reports__bar {
  gap: 8px;
}
.health-reports__menu {
  min-width: 200px;
  border-radius: 4px;
  background: var(--jot-surface);
}
.health-reports__list,
.health-reports__note {
  border-radius: 8px;
  background: var(--jot-surface);
}
.health-reports__note {
  gap: 8px;
  padding: 8px 14px;
}
</style>

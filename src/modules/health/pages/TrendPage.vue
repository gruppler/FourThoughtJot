<template>
  <q-page class="health-trend q-pa-md jot-stack">
    <health-back />
    <div>
      <h1 class="text-h5 q-ma-none">{{ nameOf(tag) }}</h1>
      <div v-if="about" class="text-grey-7 jot-selectable">{{ about }}</div>
    </div>

    <div v-if="history?.error" data-test="trend-error" class="health-trend__note" role="alert">
      <span class="jot-selectable">{{ history.error.message }}</span>
      <q-btn class="jot-h44" flat no-caps color="primary" :label="t('Retry')" @click="health.loadHistory(tag)" />
    </div>
    <q-skeleton v-if="!history?.data && !history?.error" type="rect" height="260px" />

    <q-card v-if="points.length" flat bordered>
      <q-card-section class="jot-stack">
        <q-btn-toggle
          v-model="days"
          data-test="ranges"
          class="jot-segmented jot-h44 self-start"
          unelevated
          no-caps
          toggle-color="primary"
          toggle-text-color="on-primary"
          :options="RANGES.map((value) => ({ value, label: t(`health.range${value}`) }))"
        />
        <template v-if="series.length">
          <trend-chart v-for="(one, i) in series" :key="i" :series="one" :span="span" :unit="unit" :label="t('health.chartOf', { name: nameOf(tag) })" />
        </template>
        <div v-else data-test="range-empty" class="text-grey-7">{{ t("health.rangeEmpty") }}</div>
      </q-card-section>
    </q-card>

    <q-card v-if="health.canRun && health.definition(tag)" flat bordered>
      <q-card-section><reading-field :key="tag" :tag="tag" :label="t('health.rightNow')" /></q-card-section>
    </q-card>

    <waiting-proposals />

    <health-section data-test="trend-links" :title="t('health.doctorNoticed')" :show="notes.length > 0">
      <q-list bordered separator class="health-trend__list">
        <q-item v-for="note in notes" :key="note.id">
          <q-item-section>
            <q-item-label class="jot-selectable">{{ note.text }}</q-item-label>
            <q-item-label v-if="note.when" caption>{{ note.when }}</q-item-label>
            <q-item-label v-if="note.reasoning" caption class="jot-selectable">{{ note.reasoning }}</q-item-label>
          </q-item-section>
        </q-item>
      </q-list>
    </health-section>

    <health-section data-test="trend-readings" :title="t('health.readings')" :show="points.length > 0">
      <q-list bordered separator class="health-trend__list">
        <q-item v-for="point in newest.slice(0, shown)" :key="point.id" data-test="trend-reading">
          <q-item-section class="jot-selectable">{{ amount(point.value, unit) }}</q-item-section>
          <q-item-section side>{{ date(point.timestamp) }}</q-item-section>
        </q-item>
      </q-list>
      <q-btn v-if="newest.length > shown" data-test="more-readings" class="jot-h44 self-center" flat no-caps color="primary" :label="t('health.moreReadings')" @click="shown += PAGE" />
    </health-section>
    <div v-if="history?.data && !points.length" data-test="no-readings" class="text-grey-7">{{ t("health.noReadings") }}</div>
  </q-page>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useRoute } from "vue-router";
import HealthBack from "../components/HealthBack.vue";
import HealthSection from "../components/HealthSection.vue";
import ReadingField from "../components/ReadingField.vue";
import TrendChart from "../components/TrendChart.vue";
import WaitingProposals from "../components/WaitingProposals.vue";
import { chartSeries } from "../chart.js";
import { useHealthPage, useNurseConversation } from "../nurse-conversation.js";
import { readCorrelation, readPrediction } from "../rules.js";
import { nameOf, useWords } from "../words.js";

const RANGES = [30, 90, 365, 0];
const DAY = 24 * 3600 * 1000;
const PAGE = 20;

/** One tracked thing: its chart over a chosen time, a field for a new reading, what the Doctor noticed about it, and its readings. */
export default defineComponent({
  name: "TrendPage",
  components: { HealthBack, HealthSection, ReadingField, TrendChart, WaitingProposals },
  setup() {
    const words = useWords();
    const { t, date, predicted, linked } = words;
    const route = useRoute();
    const health = useHealthPage();
    useNurseConversation();
    const tag = ref(String(route.params.tag));
    // The route's own param is gone while the page leaves.
    watch(() => route.params.tag, (now) => { if (now) tag.value = String(now); });
    const shown = ref(PAGE);
    watch(tag, (now) => {
      shown.value = PAGE;
      health.loadHistory(now);
      health.load("correlations", "predictions");
    }, { immediate: true });

    const history = computed(() => health.histories[tag.value]);
    const points = computed(() => history.value?.data?.points ?? []);
    const newest = computed(() => [...points.value].reverse());
    const definition = computed(() => history.value?.data?.definition ?? health.definition(tag.value));
    const unit = computed(() => definition.value?.unit ?? null);
    const about = computed(() => definition.value?.description ?? "");

    const days = ref(90);
    const now = Date.now();
    const all = computed(() => chartSeries(points.value, history.value?.data?.truncated));
    const span = computed(() => (days.value ? [now - days.value * DAY, Math.max(now, ...all.value.map((s) => s.points.at(-1).time))] : null));
    const series = computed(() => all.value
      .map((s) => ({ ...s, points: s.points.filter((p) => !days.value || p.time >= span.value[0]) }))
      .filter((s) => s.points.length));
    // Nothing lately: open on all of it rather than an empty chart.
    watch(points, () => { if (all.value.length && !series.value.length) days.value = 0; });

    const unitOf = (other) => health.definition(other)?.unit;
    const notes = computed(() => [
      ...(health.data("predictions") ?? []).map(readPrediction)
        .filter((p) => p && [p.action, p.outcome].includes(tag.value))
        .map((p) => ({ id: p.id, text: t("health.arrow", predicted(p, unitOf)), when: t("health.by", { date: date(p.due) }), reasoning: p.reasoning })),
      ...(health.data("correlations") ?? []).map(readCorrelation)
        .filter((c) => c?.tags.includes(tag.value))
        .map((c) => ({ id: c.id, text: linked(c.tags, c.r), reasoning: c.reasoning })),
    ].slice(0, 10));

    return { ...words, nameOf, RANGES, PAGE, health, tag, history, points, newest, shown, unit, about, days, span, series, notes };
  },
});
</script>

<style scoped>
.health-trend {
  max-width: var(--jot-column);
  margin: 0 auto;
}
.health-trend__list,
.health-trend__note {
  border-radius: 8px;
  background: var(--jot-surface);
}
.health-trend__note {
  padding: 8px 14px;
}
</style>

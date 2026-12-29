<template>
  <q-page class="health-trends q-pa-md jot-stack">
    <health-back />
    <h1 class="text-h5 q-ma-none">{{ t("health.trends") }}</h1>
    <health-section :title="t('health.trends')" :needs="['definitions', 'readings']" />
    <trend-grid v-if="health.tracked.length" :trends="health.tracked" />
    <div v-else-if="health.data('definitions')" class="text-grey-7">{{ t("health.noTrends") }}</div>
    <track-new v-if="health.canRun && health.data('definitions')" />
  </q-page>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import HealthBack from "../components/HealthBack.vue";
import HealthSection from "../components/HealthSection.vue";
import TrackNew from "../components/TrackNew.vue";
import TrendGrid from "../components/TrendGrid.vue";
import { useHealthPage } from "../nurse-conversation.js";

/** Everything with readings, most recently measured first, and a way to begin with something else. */
export default defineComponent({
  name: "TrendsPage",
  components: { HealthBack, HealthSection, TrackNew, TrendGrid },
  setup: () => ({ t: useI18n().t, health: useHealthPage() }),
});
</script>

<style scoped>
.health-trends {
  max-width: var(--jot-column);
  margin: 0 auto;
}
</style>

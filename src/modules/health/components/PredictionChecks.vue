<template>
  <health-section data-test="checks" :title="t('health.readyToCheck')" :needs="['predictions', 'readings', 'definitions']" :show="health.due.length > 0">
    <prediction-check v-for="prediction in health.due" :key="prediction.id" :prediction="prediction" />
  </health-section>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useHealthStore } from "../stores/health.js";
import HealthSection from "./HealthSection.vue";
import PredictionCheck from "./PredictionCheck.vue";

/** The Doctor's predictions whose day has come. */
export default defineComponent({
  name: "PredictionChecks",
  components: { HealthSection, PredictionCheck },
  setup: () => ({ t: useI18n().t, health: useHealthStore() }),
});
</script>

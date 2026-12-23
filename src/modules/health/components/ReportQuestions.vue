<template>
  <health-section data-test="questions" :title="t('health.curious')" :show="health.canRun && health.questions.length > 0 && Boolean(health.data('definitions'))">
    <q-card v-for="question in health.questions" :key="question.tag" flat bordered data-test="question" :data-tag="question.tag">
      <q-card-section class="report-question">
        <reading-field v-if="health.definition(question.tag)" :tag="question.tag" />
        <template v-else>
          <div class="text-body1">{{ nameOf(question.tag) }}</div>
          <start-tracking :tag="question.tag" />
        </template>
        <q-expansion-item v-if="question.reasoning" dense dense-toggle data-test="question-why" class="text-grey-7" :label="t('health.why')">
          <health-prose class="q-pa-sm" :text="question.reasoning" />
        </q-expansion-item>
      </q-card-section>
    </q-card>
  </health-section>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useHealthStore } from "../stores/health.js";
import { nameOf } from "../words.js";
import HealthProse from "./HealthProse.vue";
import HealthSection from "./HealthSection.vue";
import ReadingField from "./ReadingField.vue";
import StartTracking from "./StartTracking.vue";

/** What the Doctor's last report would like measured, each as a field, until there is a reading. */
export default defineComponent({
  name: "ReportQuestions",
  components: { HealthProse, HealthSection, ReadingField, StartTracking },
  setup: () => ({ t: useI18n().t, health: useHealthStore(), nameOf }),
});
</script>

<style scoped>
.report-question {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>

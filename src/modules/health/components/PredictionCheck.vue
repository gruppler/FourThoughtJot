<template>
  <q-card flat bordered data-test="check">
    <q-card-section class="prediction-check">
      <div>
        <div data-test="check-made" class="text-caption text-grey-7">{{ t("health.doctorPredicted", { date: date(prediction.made) }) }}</div>
        <div data-test="check-predicted" class="text-body1 jot-selectable">{{ t("health.arrow", said) }}</div>
      </div>
      <q-skeleton v-if="!read" type="text" width="70%" />
      <div v-else data-test="check-result" class="jot-selectable">{{ result }}</div>
      <reading-field v-if="read && happened.after === null && health.canRun && health.definition(prediction.outcome)" :tag="prediction.outcome" />
      <template v-if="health.canRun">
        <div class="row items-center prediction-check__answers" role="group" :aria-label="asked">
          <span class="prediction-check__asked">{{ asked }}</span>
          <q-btn
            v-for="answer in ANSWERS"
            :key="answer"
            data-test="check-answer"
            class="jot-h44"
            outline
            no-caps
            color="primary"
            :label="t(`health.${answer}`)"
            :disable="Boolean(state?.busy)"
            @click="health.answerPrediction(prediction, answer)"
          />
          <q-btn
            data-test="check-skip"
            class="jot-h44"
            flat
            no-caps
            :label="t('health.skip')"
            :disable="Boolean(state?.busy)"
            @click="health.skipPrediction(prediction)"
          />
        </div>
        <div v-if="state?.busy" class="row items-center no-wrap q-gutter-x-xs text-caption text-grey-7" role="status"><q-spinner size="14px" /> <span>{{ t("health.tellingNurse") }}</span></div>
        <div v-else-if="state?.error" data-test="check-error" class="text-caption text-negative jot-selectable" role="alert">
          {{ t("health.answerFailed", { reason: unanswered(state.error) ? t("health.unreachable") : state.error.message }) }}
        </div>
      </template>
    </q-card-section>
  </q-card>
</template>

<script>
import { computed, defineComponent, onMounted } from "vue";
import { unanswered, useHealthStore } from "../stores/health.js";
import { compare } from "../rules.js";
import { innerName, useWords } from "../words.js";
import ReadingField from "./ReadingField.vue";

const ANSWERS = ["yes", "some", "no"];

/**
 * One prediction whose day has come: what was predicted, what happened, and
 * whether the person did their part. It never says who was right.
 */
export default defineComponent({
  name: "PredictionCheck",
  components: { ReadingField },
  props: { prediction: { type: Object, required: true } },
  setup(props) {
    const { t, amount, date, predicted } = useWords();
    const health = useHealthStore();
    const unitOf = (tag) => health.definition(tag)?.unit;
    onMounted(() => { for (const tag of [props.prediction.outcome, props.prediction.action]) health.loadHistory(tag); });

    const history = (tag) => health.histories[tag];
    // One that can't be read has nothing to compare.
    const read = computed(() => [props.prediction.outcome, props.prediction.action].every((tag) => history(tag)?.data || history(tag)?.error));
    const happened = computed(() =>
      compare(props.prediction, history(props.prediction.outcome)?.data?.points ?? [], history(props.prediction.action)?.data?.points ?? [])
    );
    const said = computed(() => predicted(props.prediction, unitOf));
    const result = computed(() => {
      const { outcome, action, made, due } = props.prediction;
      const { before, after, change, at, days, average } = happened.value;
      const name = innerName(outcome);
      const lines = [];
      if (before === null) lines.push(t("health.noBefore", { name, date: date(made) }));
      else if (after === null) lines.push(t("health.noAfter", { name, date: date(made) }));
      if (change !== null) {
        const moved = change > 0 ? "health.wentUp" : change < 0 ? "health.wentDown" : "health.stayed";
        lines.push(t(moved, { name, amount: amount(Math.abs(change), unitOf(outcome)) }));
        if (at > new Date(due).setHours(23, 59, 59, 999)) lines.push(t("health.measuredLater", { date: date(at) }));
      }
      const logged = innerName(action);
      if (!days) lines.push(t("health.notLogged", { name: logged }));
      else if (average === null) lines.push(t("health.logged", { name: logged, n: days }, days));
      else lines.push(t("health.loggedAverage", { name: logged, n: days, average: amount(average, unitOf(action)) }, days));
      return lines.join(" ");
    });
    const asked = computed(() => {
      const { action, amount: much, made, due } = props.prediction;
      return t("health.wasIt", { name: innerName(action), amount: amount(much, unitOf(action)), from: date(made), to: date(due) });
    });
    const state = computed(() => health.answering[props.prediction.id]);
    return { t, date, asked, ANSWERS, health, unanswered, read, happened, said, result, state };
  },
});
</script>

<style scoped>
.prediction-check {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.prediction-check__answers {
  gap: 8px;
}
@media (max-width: 599px) {
  .prediction-check__asked {
    flex: 0 0 100%;
  }
}
</style>

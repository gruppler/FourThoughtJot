<template>
  <div class="timeline-range q-pa-md" data-test="timeline-range">
    <div class="row items-center no-wrap q-mb-sm">
      <div class="text-subtitle2">{{ t("Timeline") }}</div>
      <q-space />
      <q-btn
        data-test="timeline-all"
        flat
        dense
        no-caps
        color="primary"
        :label="t('All time')"
        :disable="!active"
        @click="$emit('change', { dateStart: '', dateEnd: '' })"
      />
    </div>
    <div v-if="!known" data-test="timeline-unknown" class="text-caption text-grey">{{ t("No thoughts in range") }}</div>
    <div v-else-if="!days" data-test="timeline-one-day" class="text-caption text-grey">
      {{ t("All thoughts are from {day}", { day: label(0) }) }}
    </div>
    <template v-else>
      <q-range
        v-model="span"
        data-test="timeline-slider"
        color="primary"
        :min="0"
        :max="days"
        :step="1"
        :aria-label="t('Timeline')"
        @change="apply"
      />
      <div class="row text-caption text-grey-7">
        <span data-test="timeline-start">{{ label(span.min) }}</span>
        <q-space />
        <span data-test="timeline-end">{{ label(span.max) }}</span>
      </div>
    </template>
  </div>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

const MS_PER_DAY = 86400000;
/** The UTC day of an ISO time, as midnight in milliseconds. */
const dayOf = (iso) => {
  const time = Date.parse(String(iso).slice(0, 10) + "T00:00:00Z");
  return Number.isNaN(time) ? null : time;
};
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);

/**
 * Rhizome's timeline: a two-handle slider over the days from the first
 * thought (`min`) to the last (`max`). Releasing a handle emits `change`
 * with `{ dateStart, dateEnd }` as YYYY-MM-DD, an end left at its limit as
 * empty, so the range stays open there as new thoughts arrive. All time
 * clears both.
 */
export default defineComponent({
  name: "TimelineRange",
  props: {
    min: { type: String, default: "" },
    max: { type: String, default: "" },
    dateStart: { type: String, default: "" },
    dateEnd: { type: String, default: "" },
  },
  emits: ["change"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const first = computed(() => dayOf(props.min));
    const last = computed(() => {
      const end = dayOf(props.max);
      return first.value === null || end === null ? null : Math.max(end, first.value);
    });
    const days = computed(() => (first.value === null ? 0 : Math.round((last.value - first.value) / MS_PER_DAY)));
    const active = computed(() => Boolean(props.dateStart || props.dateEnd));

    const index = (iso, fallback) => {
      const time = dayOf(iso);
      if (time === null || first.value === null) return fallback;
      return Math.min(days.value, Math.max(0, Math.round((time - first.value) / MS_PER_DAY)));
    };
    const span = ref({ min: 0, max: 0 });
    watch(
      () => [props.dateStart, props.dateEnd, days.value],
      () => {
        span.value = { min: index(props.dateStart, 0), max: index(props.dateEnd, days.value) };
      },
      { immediate: true }
    );

    const label = (i) => (first.value === null ? "—" : isoDay(first.value + i * MS_PER_DAY));
    function apply({ min, max }) {
      emit("change", {
        dateStart: min > 0 ? label(min) : "",
        dateEnd: max < days.value ? label(max) : "",
      });
    }

    const known = computed(() => first.value !== null);

    return { t, known, days, active, span, label, apply };
  },
});
</script>

<style scoped>
.timeline-range {
  width: min(360px, 90vw);
  overflow-x: hidden;
}
</style>

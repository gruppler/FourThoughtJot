<template>
  <form class="reading-field" data-test="reading" :data-tag="tag" @submit.prevent="save">
    <div class="row items-center no-wrap reading-field__row">
      <q-input
        v-model="value"
        data-test="reading-value"
        class="col jot-h44"
        type="number"
        step="any"
        inputmode="decimal"
        outlined
        dense
        :label="label || nameOf(tag)"
        :suffix="unit"
        :disable="busy"
      />
      <q-btn
        data-test="reading-save"
        class="jot-h44 reading-field__save"
        type="submit"
        flat
        no-caps
        color="primary"
        :label="error ? t('Retry') : t('health.save')"
        :disable="busy || numeric(value) === null"
      />
    </div>
    <div v-if="busy" data-test="reading-saving" class="row items-center no-wrap reading-field__note text-caption text-grey-7" role="status">
      <q-spinner size="14px" /> {{ t("health.saving") }}
    </div>
    <div v-else-if="error" data-test="reading-error" class="reading-field__note text-caption text-negative jot-selectable" role="alert">{{ error }}</div>
    <div v-else-if="saved" data-test="reading-saved" class="reading-field__note text-caption text-grey-7" role="status">{{ t("health.saved", { value: saved }) }}</div>
  </form>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { unanswered, useHealthStore } from "../stores/health.js";
import { useHold } from "../hold.js";
import { numeric } from "../rules.js";
import { nameOf, useWords } from "../words.js";

/**
 * A field for one reading of `tag`, now. The Nurse records it, which takes a
 * moment; until it is saved, the number stays here, also when that fails.
 */
export default defineComponent({
  name: "ReadingField",
  props: {
    tag: { type: String, required: true },
    label: { type: String, default: "" },
  },
  emits: ["saved"],
  setup(props, { emit }) {
    const { t, amount } = useWords();
    const health = useHealthStore();
    const state = computed(() => health.saving[props.tag]);
    const value = ref(state.value?.value ?? "");
    const saved = ref("");
    useHold(() => String(value.value ?? "") !== "");
    const unit = computed(() => health.definition(props.tag)?.unit ?? undefined);
    const busy = computed(() => Boolean(state.value?.busy));
    const error = computed(() => {
      const failure = state.value?.error;
      if (!failure) return "";
      if (failure.kind === "review") return t("health.readingReview");
      if (failure.kind === "recorded") return t("health.readingRecorded");
      if (failure.kind === "unrecorded") return t("health.readingUnrecorded");
      return unanswered(failure) ? t("health.unreachable") : t("health.readingFailed", { reason: failure.message });
    });
    async function save() {
      if (busy.value || numeric(value.value) === null) return;
      saved.value = "";
      const typed = value.value;
      if (!(await health.saveReading(props.tag, typed))) return;
      value.value = "";
      saved.value = amount(numeric(typed), unit.value);
      emit("saved");
    }
    return { t, nameOf, numeric, value, unit, busy, error, saved, save };
  },
});
</script>

<style scoped>
.reading-field__row {
  gap: 8px;
}
.reading-field__save {
  min-width: 64px;
}
.reading-field__note {
  gap: 6px;
  padding: 4px 2px 0;
}
</style>

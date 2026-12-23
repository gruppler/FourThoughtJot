<template>
  <q-btn v-if="!open" data-test="start-tracking" class="jot-h44 self-start" outline no-caps color="primary" :label="t('health.startTracking')" @click="open = true" />
  <form v-else class="start-tracking" data-test="tracking-form" @submit.prevent="create">
    <q-input v-model="description" data-test="tracking-name" outlined dense autofocus :label="t('health.whatIsIt')" />
    <q-input v-model="unit" data-test="tracking-unit" outlined dense :label="t('health.unitOptional')" />
    <q-option-group v-model="kind" data-test="tracking-kind" type="radio" :options="KINDS.map((value) => ({ value, label: t(`health.kind${value[0].toUpperCase()}${value.slice(1)}`) }))" :aria-label="t('health.kind')" />
    <div v-if="error" class="text-negative text-caption jot-selectable" role="alert">{{ error }}</div>
    <div class="row justify-end q-gutter-x-sm">
      <q-btn class="jot-h44" flat no-caps :label="t('Cancel')" :disable="busy" @click="open = false" />
      <q-btn data-test="tracking-create" class="jot-h44" type="submit" unelevated no-caps color="primary" text-color="on-primary" :label="t('health.startTracking')" :loading="busy" :disable="!description.trim()" />
    </div>
  </form>
</template>

<script>
import { defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useHold } from "../hold.js";
import { useHealthStore } from "../stores/health.js";
import { nameOf } from "../words.js";

const KINDS = ["measurement", "rating", "amount"];

/** A short form that begins tracking `tag`, which the Doctor asked about and nothing records yet. */
export default defineComponent({
  name: "StartTracking",
  props: { tag: { type: String, required: true } },
  setup(props) {
    const health = useHealthStore();
    const open = ref(false);
    useHold(() => open.value);
    const description = ref(nameOf(props.tag));
    const unit = ref("");
    const kind = ref("measurement");
    const busy = ref(false);
    const error = ref("");
    async function create() {
      busy.value = true;
      error.value = "";
      try {
        await health.startTracking({ tag: props.tag, description: description.value.trim(), unit: unit.value.trim(), kind: kind.value });
      } catch (err) {
        error.value = err.message;
      } finally {
        busy.value = false;
      }
    }
    return { t: useI18n().t, KINDS, open, description, unit, kind, busy, error, create };
  },
});
</script>

<style scoped>
.start-tracking {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>

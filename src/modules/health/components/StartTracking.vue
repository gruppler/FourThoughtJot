<template>
  <q-btn v-if="!open" data-test="start-tracking" class="jot-h44 self-start" outline no-caps color="primary" :label="label || t('health.startTracking')" @click="open = true" />
  <form v-else class="start-tracking" data-test="tracking-form" @submit.prevent="create">
    <q-input v-if="!tag" v-model="name" data-test="tracking-tag" outlined dense autofocus maxlength="60" :label="t('health.trackingName')" />
    <q-input v-model="description" data-test="tracking-name" outlined dense :autofocus="Boolean(tag)" :label="t(tag ? 'health.whatIsIt' : 'health.whatIsItOptional')" />
    <q-input v-model="unit" data-test="tracking-unit" outlined dense :label="t('health.unitOptional')" />
    <q-option-group v-model="kind" data-test="tracking-kind" type="radio" :options="KINDS.map((value) => ({ value, label: t(`health.kind${value[0].toUpperCase()}${value.slice(1)}`) }))" :aria-label="t('health.kind')" />
    <div v-if="error" class="text-negative text-caption jot-selectable" role="alert">{{ error }}</div>
    <div class="row justify-end q-gutter-x-sm">
      <q-btn class="jot-h44" flat no-caps :label="t('Cancel')" :disable="busy" @click="open = false" />
      <q-btn data-test="tracking-create" class="jot-h44" type="submit" unelevated no-caps color="primary" text-color="on-primary" :label="t('health.startTracking')" :loading="busy" :disable="!ready" />
    </div>
  </form>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useHold } from "../hold.js";
import { useHealthStore } from "../stores/health.js";
import { nameOf, tagOf } from "../words.js";

const KINDS = ["measurement", "rating", "amount", "session"];
// A length of time means nothing without its unit.
const SESSION_UNIT = "min";

/**
 * A short form that begins tracking `tag`, which the Doctor asked about and
 * nothing records yet, or without one, whatever the person names. Emits
 * `started` with the tag, also when that was tracked already.
 */
export default defineComponent({
  name: "StartTracking",
  props: {
    tag: { type: String, default: "" },
    label: { type: String, default: "" },
  },
  emits: ["started"],
  setup(props, { emit }) {
    const health = useHealthStore();
    const open = ref(false);
    useHold(() => open.value);
    const name = ref("");
    const description = ref(props.tag && nameOf(props.tag));
    const ready = computed(() => Boolean(props.tag ? description.value.trim() : tagOf(name.value)));
    const unit = ref("");
    const kind = ref("measurement");
    watch(kind, (now, before) => {
      if (now === "session" && !unit.value.trim()) unit.value = SESSION_UNIT;
      else if (before === "session" && unit.value === SESSION_UNIT) unit.value = "";
    });
    const busy = ref(false);
    const error = ref("");
    async function create() {
      if (!ready.value || busy.value) return;
      const tag = props.tag || tagOf(name.value);
      const known = (health.data("definitions") ?? []).find((d) => d.tag.toLowerCase() === tag.toLowerCase());
      if (known) return emit("started", known.tag);
      busy.value = true;
      error.value = "";
      try {
        await health.startTracking({ tag, description: description.value.trim() || name.value.trim(), unit: unit.value.trim(), kind: kind.value });
        emit("started", tag);
      } catch (err) {
        error.value = err.message;
      } finally {
        busy.value = false;
      }
    }
    return { t: useI18n().t, KINDS, open, name, ready, description, unit, kind, busy, error, create };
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

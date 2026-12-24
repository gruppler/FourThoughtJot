<template>
  <div class="row items-center no-wrap health-back">
    <q-btn data-test="back" class="jot-h44" flat dense no-caps :icon="icons.arrow_left" :label="label || t('health.title')" :to="to" />
  </div>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";

/** The way up from one of Health's pages. */
export default defineComponent({
  name: "HealthBack",
  props: {
    to: { type: String, default: "/health" },
    label: { type: String, default: "" },
  },
  setup: () => ({ t: useI18n().t, icons: ICONS }),
});
</script>

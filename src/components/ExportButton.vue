<template>
  <q-btn
    data-test="export"
    v-bind="$attrs"
    :icon="failed ? icons.error : icons.export"
    :color="failed ? 'negative' : color"
    :loading="exporting"
    :aria-label="tip"
    @click="run"
  >
    <q-tooltip>{{ tip }}</q-tooltip>
  </q-btn>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { countRows, downloadCsv, toCsv } from "src/utils/export-csv.js";
import ICONS from "src/icons.js";

/**
 * Downloads thoughts as CSV with Rhizome's export columns. `collect()`
 * resolves `{ entries, complete }` (or a plain list), or `{ csv }` already
 * written by the node; `name` is the file
 * name. A failure turns the button red with the reason in its tooltip, and
 * pressing it again retries. Emits `exported(count)`.
 */
export default defineComponent({
  name: "ExportButton",
  inheritAttrs: false,
  props: {
    collect: { type: Function, required: true },
    name: { type: String, default: "fourthoughts.csv" },
    label: { type: String, default: "" },
    color: { type: String, default: undefined },
  },
  emits: ["exported"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const exporting = ref(false);
    const failed = ref("");
    const partial = ref(false);

    const tip = computed(() => {
      if (failed.value) return t("exportFailed", { error: failed.value });
      if (partial.value) return t("exportPartial");
      return props.label || t("Download as CSV");
    });

    async function run() {
      if (exporting.value) return;
      exporting.value = true;
      failed.value = "";
      try {
        const result = await props.collect();
        partial.value = !Array.isArray(result) && result.complete === false;
        // The node's own CSV, or one written here from the thoughts.
        if (typeof result?.csv === "string") {
          downloadCsv(props.name, result.csv);
          emit("exported", countRows(result.csv));
        } else {
          const entries = Array.isArray(result) ? result : result.entries;
          downloadCsv(props.name, toCsv(entries));
          emit("exported", entries.length);
        }
      } catch (err) {
        failed.value = err?.message || t("Could not export");
      } finally {
        exporting.value = false;
      }
    }

    return { t, icons: ICONS, exporting, failed, tip, run };
  },
});
</script>

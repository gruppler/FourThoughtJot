<template>
  <model-settings :calls="calls" :words="words" @saved="saved" />
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ModelSettings from "components/ModelSettings.vue";
import { useHealthApi } from "../api.js";
import { useHealthStore } from "../stores/health.js";

/** How Health's agents run for everyone on the node, on Admin's Models page. Self-Health keeps this apart from Iris's. */
export default defineComponent({
  name: "HealthModels",
  components: { ModelSettings },
  setup() {
    const { t } = useI18n();
    const health = useHealthStore();
    // Whether agents can work may have changed. A page not opened yet reads it itself.
    const saved = () => { if (health.sections.state) health.loadState(); };
    const words = {
      intro: t("health.modelsIntro"),
      runs: t("health.agentsRun"),
      keys: t("health.keysHelp"),
      chatHint: t("health.chatModelHint"),
      excluded: (names, count) => t("health.modelsExcluded", { names }, count),
    };
    return { saved, calls: useHealthApi(), words };
  },
});
</script>

<template>
  <model-settings :calls="calls" :words="words" />
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useIrisName } from "src/composables/iris-name.js";
import ModelSettings from "components/ModelSettings.vue";

/** How Iris runs for everyone on the node. */
export default defineComponent({
  name: "AdminModelsPage",
  components: { ModelSettings },
  setup() {
    const { t } = useI18n();
    const irisName = useIrisName();
    const words = computed(() => {
      const name = irisName.value;
      return {
        intro: t("modelsIntro", { name }),
        runs: t("How {name} runs", { name }),
        keys: t("apiKeysHelp"),
        chatHint: t("chatModelHint", { name }),
        excluded: (names, count) => t("modelsExcluded", { names, name }, count),
      };
    });
    return { calls: useRhizome(), words };
  },
});
</script>

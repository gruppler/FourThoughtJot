<template>
  <div class="jot-stack">
    <q-btn-toggle
      v-if="owners.length > 1"
      data-test="admin-models-for"
      class="jot-segmented jot-h44 self-start"
      :model-value="shown.value"
      :options="owners"
      :aria-label="t('Whose models')"
      unelevated
      no-caps
      toggle-color="primary"
      toggle-text-color="on-primary"
      @update:model-value="show"
    />
    <!-- Kept, so looking at the other's does not lose what is not saved yet. -->
    <keep-alive v-if="ready">
      <model-settings v-if="shown.value === IRIS" key="iris" :calls="calls" :words="words" />
      <component :is="shown.component" v-else :key="shown.value" />
    </keep-alive>
  </div>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { useRhizome } from "src/services/rhizome/index.js";
import { useIrisName } from "src/composables/iris-name.js";
import ModelSettings from "components/ModelSettings.vue";
import { useModulesStore } from "stores/modules";

const IRIS = "iris";

/**
 * How agents run for everyone on the node: Iris, and those of each module
 * that has some (`models`). `?for=<module id>` opens a module's.
 */
export default defineComponent({
  name: "AdminModelsPage",
  components: { ModelSettings },
  setup() {
    const { t } = useI18n();
    const route = useRoute();
    const router = useRouter();
    const irisName = useIrisName();
    const modules = useModulesStore();

    const owners = computed(() => [
      { value: IRIS, label: irisName.value },
      ...modules.available.filter((m) => m.models).map((m) => ({ value: m.id, label: t(m.nav.label), component: m.models })),
    ]);
    const shown = computed(() => owners.value.find((o) => o.value === route.query.for) ?? owners.value[0]);
    const show = (value) => router.replace({ query: { ...route.query, for: value === IRIS ? undefined : value } });

    // Opened at a module's: wait to know that it is there, rather than start with Iris's.
    const ready = ref(!route.query.for);
    modules.load().then(() => { ready.value = true; });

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
    return { t, IRIS, owners, shown, show, ready, calls: useRhizome(), words };
  },
});
</script>

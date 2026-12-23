<template>
  <q-page class="health-settings q-pa-md jot-stack">
    <health-back />
    <h1 class="text-h5 q-ma-none">{{ t("health.settings") }}</h1>

    <q-card v-if="session.privateProcessing?.eligible" flat bordered data-test="settings-privacy">
      <q-card-section class="jot-stack">
        <h2 class="text-subtitle1 q-ma-none">{{ t("health.privateContent") }}</h2>
        <private-processing />
      </q-card-section>
    </q-card>

    <model-settings v-if="session.isAdmin" :calls="calls" :words="words" @saved="changed" />
    <q-card v-else flat bordered data-test="settings-member">
      <q-card-section>{{ t("health.modelsByAdmin") }}</q-card-section>
    </q-card>
  </q-page>
</template>

<script>
import { computed, defineComponent, watch } from "vue";
import { useI18n } from "vue-i18n";
import ModelSettings from "components/ModelSettings.vue";
import PrivateProcessing from "components/PrivateProcessing.vue";
import { useIrisName } from "src/composables/iris-name.js";
import { useSessionStore } from "stores/session";
import { useHealthApi } from "../api.js";
import HealthBack from "../components/HealthBack.vue";
import { useHealthStore } from "../stores/health.js";

/**
 * What decides whether and how Health's agents work: the person's own switch
 * for private content, and, for an administrator, the models, which
 * Self-Health keeps apart from Iris's.
 */
export default defineComponent({
  name: "HealthSettingsPage",
  components: { HealthBack, ModelSettings, PrivateProcessing },
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();
    const health = useHealthStore();
    // Whether agents can work may have changed. A page not opened yet reads it itself.
    const changed = () => { if (health.sections.state) health.loadState(); };
    watch(() => session.privateProcessing?.allow_external, changed);
    const irisName = useIrisName();
    const words = computed(() => ({
      intro: t("health.modelsIntro", { name: irisName.value }),
      runs: t("health.agentsRun"),
      keys: t("health.keysHelp"),
      chatHint: t("health.chatModelHint"),
      excluded: (names, count) => t("health.modelsExcluded", { names }, count),
    }));
    return { t, session, changed, calls: useHealthApi(), words };
  },
});
</script>

<style scoped>
.health-settings {
  max-width: 720px;
  margin: 0 auto;
}
</style>

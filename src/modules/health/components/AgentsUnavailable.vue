<template>
  <q-card flat bordered data-test="agents-unavailable">
    <q-card-section class="jot-stack">
      <div class="text-subtitle1">{{ t("health.agentsOff") }}</div>
      <template v-if="needsPermission">
        <div>{{ t("health.agentsNeedPrivate") }}</div>
        <private-processing />
      </template>
      <template v-else>
        <div data-test="agents-reason" class="jot-selectable">{{ inference.reason }}</div>
        <div v-if="!inference.can_configure" class="text-grey-7">{{ t("health.agentsAskAdmin") }}</div>
        <q-btn v-else data-test="agents-models" class="jot-h44 self-start" outline no-caps color="primary" :label="t('health.chooseModels')" to="/admin/models?for=health" />
      </template>
    </q-card-section>
  </q-card>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import PrivateProcessing from "components/PrivateProcessing.vue";
import { useSessionStore } from "stores/session";
import { useHealthStore } from "../stores/health.js";

/**
 * Why no agent can work for this account, and what fixes it: for private
 * content, the person's own switch, which stays as they left it; otherwise,
 * whom to ask, or for an administrator, where to choose the models.
 */
export default defineComponent({
  name: "AgentsUnavailable",
  components: { PrivateProcessing },
  setup() {
    const session = useSessionStore();
    const health = useHealthStore();
    const inference = computed(() => health.inference ?? {});
    // Self-Health gives its reason only in words.
    const needsPermission = computed(() =>
      Boolean(session.privateProcessing?.eligible) && !session.privateProcessing.allow_external && /private content/i.test(inference.value.reason ?? "")
    );
    return { t: useI18n().t, inference, needsPermission };
  },
});
</script>

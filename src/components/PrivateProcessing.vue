<template>
  <div class="jot-stack">
    <q-toggle
      data-test="allow-external"
      :model-value="session.privateProcessing.allow_external"
      :label="t('Allow external models to process my private content')"
      :disable="saving"
      @update:model-value="set"
    />
    <div class="text-caption text-grey-7">
      {{ t("When disabled, private content stays on this machine. Private thoughts are never broadcast in either setting.") }}
    </div>
    <div v-if="message" data-test="privacy-message" role="status" class="text-caption jot-selectable" :class="failed ? 'text-negative' : 'text-positive'">
      {{ message }}
    </div>
  </div>
</template>

<script>
import { defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";

/** Whether outside models may read the speaker's private thoughts. Only for an account where `privateProcessing.eligible`. */
export default defineComponent({
  name: "PrivateProcessing",
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();
    const saving = ref(false);
    const message = ref("");
    const failed = ref(false);
    async function set(allow) {
      saving.value = true;
      message.value = "";
      try {
        await session.setPrivateProcessing(allow);
        failed.value = false;
        message.value = t("Saved.");
      } catch (err) {
        failed.value = true;
        message.value = err.message || t("Could not save preference");
      } finally {
        saving.value = false;
      }
    }
    return { t, session, saving, message, failed, set };
  },
});
</script>

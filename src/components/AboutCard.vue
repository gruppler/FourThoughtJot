<template>
  <q-card flat bordered data-test="about-card">
    <q-card-section class="jot-stack">
      <div class="text-subtitle1">{{ t("About") }}</div>
      <div data-test="app-version" class="text-body1">
        {{ t("FourThought Jot {version}", { version }) }}
      </div>
      <div class="row q-gutter-sm">
        <q-btn
          data-test="open-whats-new"
          outline
          no-caps
          :icon="icons.whats_new"
          :label="t(`What's new`)"
          @click="setWhatsNew(true)"
        />
        <q-btn
          v-if="update.registered"
          data-test="check-updates"
          outline
          no-caps
          :icon="icons.update"
          :label="t('Check for updates')"
          :loading="checking"
          @click="check"
        />
      </div>
      <div v-if="message" data-test="update-message" role="status" class="text-caption jot-selectable" :class="failed ? 'text-negative' : 'text-grey-7'">
        {{ message }}
      </div>
      <q-toggle
        data-test="whats-new-after-update"
        :model-value="settings.whatsNewAfterUpdate"
        :label="t(`Show what's new after an update`)"
        @update:model-value="settings.setWhatsNewAfterUpdate"
      />
      <div v-if="update.registered">
        <q-toggle
          data-test="auto-update"
          :model-value="settings.autoUpdate"
          :label="t('Update automatically')"
          @update:model-value="settings.setAutoUpdate"
        />
        <div class="text-caption text-grey-7">{{ t("Reloads into a new version while Jot is out of view or idle. Off, Jot only offers to reload.") }}</div>
      </div>
    </q-card-section>
  </q-card>
</template>

<script>
import { defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { useSettingsStore } from "stores/settings";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { checkForUpdate, state as update } from "src/services/app-update.js";
import { APP_VERSION } from "src/utils/changelog.js";

const OUTCOMES = {
  ready: "A new version is ready.",
  found: "A new version is ready.",
  current: "You have the latest version.",
};

/**
 * Settings' About card: the running version, What's new (opened by the
 * layout), whether it opens after an update, and, where a service worker is
 * registered, Check for updates and whether updates are automatic. A new version found here shows the layout's
 * Reload offer.
 */
export default defineComponent({
  name: "AboutCard",
  setup() {
    const { t } = useI18n();
    const settings = useSettingsStore();
    const { setOpen: setWhatsNew } = useRouteDialog("whats-new");

    const checking = ref(false);
    const message = ref("");
    const failed = ref(false);
    async function check() {
      checking.value = true;
      message.value = "";
      try {
        const outcome = await checkForUpdate();
        failed.value = false;
        message.value = t(OUTCOMES[outcome]);
      } catch {
        failed.value = true;
        message.value = t("Could not check for updates. Try again when you're online.");
      } finally {
        checking.value = false;
      }
    }

    return { t, icons: ICONS, version: APP_VERSION, settings, update, setWhatsNew, checking, message, failed, check };
  },
});
</script>

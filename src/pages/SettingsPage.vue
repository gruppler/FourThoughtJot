<template>
  <q-page class="settings-page q-pa-md jot-stack">
    <div class="text-h5">{{ t("Settings") }}</div>

    <q-card flat bordered data-test="account-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Account") }}</div>
        <div data-test="account">
          <div class="text-body1">{{ session.displayName }}</div>
          <div class="text-caption text-grey">{{ t("Node") }}: <span class="jot-selectable">{{ session.nodeUrl }}</span></div>
        </div>
        <q-btn
          data-test="logout"
          class="self-start"
          color="negative"
          outline
          :label="t('Log Out')"
          :loading="loggingOut"
          @click="logout"
        />
        <change-password-form />
      </q-card-section>
    </q-card>

    <q-card flat bordered data-test="appearance-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Appearance") }}</div>
        <q-btn
          data-test="theme-toggle"
          class="self-start"
          outline
          no-caps
          icon="dark_mode"
          :label="themeLabel"
          @click="cycleTheme"
          @contextmenu.prevent="resetTheme"
        />
      </q-card-section>
    </q-card>

    <q-card v-if="session.privateProcessing?.eligible" flat bordered data-test="privacy-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Private content") }}</div>
        <q-toggle
          data-test="allow-external"
          :model-value="session.privateProcessing.allow_external"
          :label="t('Allow external models to process my private content')"
          :disable="savingPrivacy"
          @update:model-value="setPrivacy"
        />
        <div class="text-caption text-grey-7">
          {{ t("When disabled, private content stays on this machine. Private thoughts are never broadcast in either setting.") }}
        </div>
        <div v-if="privacyMessage" data-test="privacy-message" role="status" class="text-caption jot-selectable" :class="privacyFailed ? 'text-negative' : 'text-positive'">
          {{ privacyMessage }}
        </div>
      </q-card-section>
    </q-card>

    <notifications-card />

    <q-card flat bordered data-test="defaults-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Defaults") }}</div>
        <defaults-selects />
      </q-card-section>
    </q-card>

    <extension-card />

    <q-card flat bordered data-test="outbox-slot">
      <q-card-section>
        <outbox-list />
      </q-card-section>
    </q-card>

    <about-card />
  </q-page>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";
import { useSettingsStore } from "stores/settings";
import { useLogout } from "src/composables/logout.js";
import DefaultsSelects from "components/DefaultsSelects.vue";
import OutboxList from "components/OutboxList.vue";
import ChangePasswordForm from "components/ChangePasswordForm.vue";
import ExtensionCard from "components/ExtensionCard.vue";
import NotificationsCard from "components/NotificationsCard.vue";
import AboutCard from "components/AboutCard.vue";

const THEME_LABELS = new Map([
  ["auto", "Auto theme"],
  [true, "Dark theme"],
  [false, "Light theme"],
]);

const NEXT_THEME = new Map([
  ["auto", true],
  [true, false],
  [false, "auto"],
]);

export default defineComponent({
  name: "SettingsPage",
  components: { DefaultsSelects, OutboxList, ChangePasswordForm, ExtensionCard, NotificationsCard, AboutCard },
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();
    const settings = useSettingsStore();

    const themeLabel = computed(() => t(THEME_LABELS.get(settings.dark)));
    const cycleTheme = () => settings.setDark(NEXT_THEME.get(settings.dark));
    const resetTheme = () => settings.setDark(null);

    const { loggingOut, logout } = useLogout();

    // As in Rhizome: shown to accounts that may use outside models at all.
    const savingPrivacy = ref(false);
    const privacyMessage = ref("");
    const privacyFailed = ref(false);
    async function setPrivacy(allow) {
      savingPrivacy.value = true;
      privacyMessage.value = "";
      try {
        await session.setPrivateProcessing(allow);
        privacyFailed.value = false;
        privacyMessage.value = t("Saved.");
      } catch (err) {
        privacyFailed.value = true;
        privacyMessage.value = err.message || t("Could not save preference");
      } finally {
        savingPrivacy.value = false;
      }
    }

    return {
      t,
      session,
      settings,
      themeLabel,
      cycleTheme,
      resetTheme,
      loggingOut,
      logout,
      savingPrivacy,
      privacyMessage,
      privacyFailed,
      setPrivacy,
    };
  },
});
</script>

<style scoped>
.settings-page {
  max-width: 560px;
  margin: 0 auto;
}
</style>

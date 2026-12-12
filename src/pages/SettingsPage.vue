<template>
  <q-page class="settings-page q-pa-md jot-stack">
    <div class="text-h5">{{ t("Settings") }}</div>

    <q-card flat bordered data-test="account-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Account") }}</div>
        <div data-test="account">
          <div class="text-body1">{{ session.displayName }}</div>
          <div class="text-caption text-grey">{{ t("Node") }}: {{ session.nodeUrl }}</div>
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

    <q-card flat bordered data-test="defaults-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Defaults") }}</div>
        <defaults-selects />
      </q-card-section>
    </q-card>

    <q-card flat bordered data-test="outbox-slot">
      <q-card-section>
        <outbox-list />
      </q-card-section>
    </q-card>
  </q-page>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";
import { useSettingsStore } from "stores/settings";
import { useLogout } from "src/composables/logout.js";
import DefaultsSelects from "components/DefaultsSelects.vue";
import OutboxList from "components/OutboxList.vue";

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
  components: { DefaultsSelects, OutboxList },
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();
    const settings = useSettingsStore();

    const themeLabel = computed(() => t(THEME_LABELS.get(settings.dark)));
    const cycleTheme = () => settings.setDark(NEXT_THEME.get(settings.dark));
    const resetTheme = () => settings.setDark(null);

    const { loggingOut, logout } = useLogout();

    return {
      t,
      session,
      settings,
      themeLabel,
      cycleTheme,
      resetTheme,
      loggingOut,
      logout,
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

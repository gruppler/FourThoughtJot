<template>
  <div class="settings-page q-pa-md column q-gutter-lg">
    <div class="row items-center q-gutter-sm">
      <div class="text-h5">{{ t("Settings") }}</div>
      <outbox-badge />
    </div>

    <section data-test="account" class="column q-gutter-xs">
      <div class="text-subtitle1">{{ t("Account") }}</div>
      <div class="text-body1">{{ session.displayName }}</div>
      <div class="text-caption text-grey">{{ t("Node") }}: {{ session.nodeUrl }}</div>
    </section>

    <section>
      <q-btn
        data-test="theme-toggle"
        flat
        no-caps
        icon="dark_mode"
        :label="themeLabel"
        @click="cycleTheme"
        @contextmenu.prevent="resetTheme"
      />
    </section>

    <section>
      <defaults-selects />
    </section>

    <section data-test="outbox-slot">
      <outbox-list />
    </section>

    <section>
      <q-btn
        data-test="logout"
        color="negative"
        outline
        :label="t('Log Out')"
        :loading="loggingOut"
        @click="logout"
      />
    </section>
  </div>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useSessionStore } from "stores/session";
import { useSettingsStore } from "stores/settings";
import { leavingSession } from "src/router/session-redirect.js";
import DefaultsSelects from "components/DefaultsSelects.vue";
import OutboxBadge from "components/OutboxBadge.vue";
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
  components: { DefaultsSelects, OutboxBadge, OutboxList },
  setup() {
    const { t } = useI18n();
    const router = useRouter();
    const session = useSessionStore();
    const settings = useSettingsStore();

    const themeLabel = computed(() => t(THEME_LABELS.get(settings.dark)));
    const cycleTheme = () => settings.setDark(NEXT_THEME.get(settings.dark));
    const resetTheme = () => settings.setDark(null);

    const loggingOut = ref(false);

    // `logout()` reports a logout request that failed for any reason in
    // `lastError`; after an `auth` failure the node session is already gone.
    const logout = async () => {
      if (loggingOut.value) return;
      loggingOut.value = true;
      try {
        await leavingSession(async () => {
          await session.logout();
          const kind = session.lastError?.kind;
          const query = kind && kind !== "auth" ? { notice: "local-logout" } : {};
          await router.replace({ path: "/login", query });
        });
      } finally {
        loggingOut.value = false;
      }
    };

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
  max-width: 480px;
}
</style>

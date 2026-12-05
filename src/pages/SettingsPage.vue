<template>
  <div class="settings-page q-pa-md column q-gutter-lg">
    <div class="text-h5">{{ t("Settings") }}</div>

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

    <section class="column q-gutter-md">
      <q-select
        :model-value="settings.defaultTier"
        :options="tierOptions"
        :label="t('Default tier')"
        emit-value
        map-options
        outlined
        @update:model-value="(tier) => settings.setDefaults({ tier })"
      />
      <q-select
        :model-value="settings.defaultDomain"
        :options="domainOptions"
        :label="t('Default domain')"
        emit-value
        map-options
        outlined
        @update:model-value="(domain) => settings.setDefaults({ domain })"
      />
    </section>

    <section data-test="outbox-slot">
      <slot name="outbox" />
    </section>

    <section>
      <q-btn
        data-test="logout"
        color="negative"
        outline
        :label="t('Log Out')"
        @click="logout"
      />
    </section>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useSessionStore } from "stores/session";
import { useSettingsStore } from "stores/settings";
import { ALLOWED_DOMAINS, ALLOWED_TIERS } from "src/constants/fourthought.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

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
  setup() {
    const { t } = useI18n();
    const router = useRouter();
    const session = useSessionStore();
    const settings = useSettingsStore();

    const options = (values) =>
      computed(() => values.map((value) => ({ value, label: t(capitalize(value)) })));
    const tierOptions = options(ALLOWED_TIERS);
    const domainOptions = options(ALLOWED_DOMAINS);

    const themeLabel = computed(() => t(THEME_LABELS.get(settings.dark)));
    const cycleTheme = () => settings.setDark(NEXT_THEME.get(settings.dark));
    const resetTheme = () => settings.setDark(null);

    // `logout()` reports a request that never reached the node in `lastError`.
    const logout = async () => {
      await session.logout();
      const query = session.lastError?.kind ? { notice: "local-logout" } : {};
      await router.replace({ path: "/login", query });
    };

    return {
      t,
      session,
      settings,
      tierOptions,
      domainOptions,
      themeLabel,
      cycleTheme,
      resetTheme,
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

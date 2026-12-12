<template>
  <q-layout view="hHh LpR fFf">
    <q-header elevated class="text-on-primary">
      <q-toolbar>
        <q-toolbar-title>{{ t("appTitle") }}</q-toolbar-title>
        <outbox-badge class="q-mr-sm" />
        <q-btn
          data-test="account"
          flat
          round
          :icon="icons.account"
          :aria-label="t('Account menu')"
        >
          <q-menu anchor="bottom right" self="top right">
            <q-list style="min-width: 180px">
              <q-item-label data-test="account-name" header>{{ session.displayName }}</q-item-label>
              <q-item data-test="menu-settings" v-close-popup clickable to="/settings">
                <q-item-section avatar><q-icon :name="icons.settings" /></q-item-section>
                <q-item-section>{{ t("Settings") }}</q-item-section>
              </q-item>
              <q-item data-test="menu-logout" v-close-popup clickable :disable="loggingOut" @click="logout">
                <q-item-section avatar><q-icon :name="icons.logout" /></q-item-section>
                <q-item-section>{{ t("Log Out") }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
      </q-toolbar>
    </q-header>

    <q-drawer v-if="wide" :model-value="true" mini bordered :width="200" :breakpoint="0" show-if-above>
      <q-list :aria-label="t('Navigation')">
        <q-item
          v-for="item in nav"
          :key="item.to"
          data-test="rail-item"
          clickable
          :to="item.to"
          :exact="item.to === '/'"
        >
          <q-item-section avatar><q-icon :name="item.icon" /></q-item-section>
          <q-item-section>{{ item.label }}</q-item-section>
          <q-tooltip anchor="center right" self="center left">{{ item.label }}</q-tooltip>
        </q-item>
      </q-list>
    </q-drawer>

    <q-page-container>
      <router-view />
    </q-page-container>

    <q-footer v-if="!wide" bordered class="text-on-primary">
      <q-tabs dense align="justify" :aria-label="t('Navigation')">
        <q-route-tab
          v-for="item in nav"
          :key="item.to"
          :to="item.to"
          :exact="item.to === '/'"
          :icon="item.icon"
          :label="item.label"
          no-caps
        />
      </q-tabs>
    </q-footer>
  </q-layout>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useQuasar } from "quasar";
import { useSessionStore } from "stores/session";
import { useLogout } from "src/composables/logout.js";
import OutboxBadge from "components/OutboxBadge.vue";
import ICONS from "src/icons.js";

/**
 * The signed-in app shell: a header with the outbox badge and the account
 * menu, and Feed / Settings navigation as bottom tabs on narrow screens or a
 * mini side rail above `$q.screen.gt.sm`. The feed's own button composes.
 */
export default defineComponent({
  name: "AppLayout",
  components: { OutboxBadge },
  setup() {
    const { t } = useI18n();
    const $q = useQuasar();
    const session = useSessionStore();
    const { loggingOut, logout } = useLogout();

    const wide = computed(() => $q.screen.gt.sm);
    const nav = computed(() => [
      { to: "/", icon: ICONS.feed, label: t("Feed") },
      { to: "/settings", icon: ICONS.settings, label: t("Settings") },
    ]);

    return { t, icons: ICONS, session, wide, nav, loggingOut, logout };
  },
});
</script>

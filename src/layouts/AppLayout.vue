<template>
  <q-layout view="hHh LpR fFf">
    <q-header elevated class="text-on-primary">
      <!-- Sticky parts of a page sit just inside the header and footer. -->
      <q-resize-observer @resize="({ height }) => setBar('header', height)" />
      <q-toolbar>
        <q-avatar data-test="app-icon" size="36px" class="q-mr-sm">
          <img :src="appIcon" alt="" />
        </q-avatar>
        <q-toolbar-title class="q-pl-none">{{ t("appTitle") }}</q-toolbar-title>
        <outbox-badge class="q-mr-sm" />
        <notifications-button class="q-mr-xs" />
        <q-btn
          data-test="account"
          flat
          round
          :icon="icons.account"
          :aria-label="t('Account menu')"
        >
          <q-menu anchor="bottom right" self="top right">
            <q-list style="min-width: 180px">
              <q-item data-test="account-header" class="app-layout__account">
                <q-item-section avatar><q-icon :name="icons.account" size="md" color="primary" /></q-item-section>
                <q-item-section>
                  <q-item-label data-test="account-name" class="text-weight-medium">{{ session.displayName }}</q-item-label>
                  <q-item-label v-if="nodeHost" data-test="account-node" caption>{{ nodeHost }}</q-item-label>
                </q-item-section>
              </q-item>
              <q-separator />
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

    <q-drawer v-if="wide" :model-value="true" :mini="!full" bordered :width="216" :breakpoint="0" show-if-above>
      <nav-rail :nav="nav" :section="section" :full="full" @toggle="settings.setNav(full ? 'mini' : 'full')" />
    </q-drawer>

    <q-page-container>
      <router-view :key="pageOwner" />
      <q-page-sticky v-if="update.ready" position="bottom" :offset="[0, 18]" class="app-update">
        <q-banner dense rounded data-test="app-update" class="app-update__banner bg-grey-9 text-white" role="status">
          {{ t("A new version of Jot is ready") }}
          <template #action>
            <q-btn
              data-test="app-update-reload"
              flat
              dense
              no-caps
              color="primary"
              :label="t('Reload')"
              :loading="update.applying"
              @click="applyUpdate"
            />
          </template>
        </q-banner>
      </q-page-sticky>
      <whats-new-dialog :model-value="whatsNew" @update:model-value="setWhatsNew" />
    </q-page-container>

    <q-footer v-if="!wide" bordered class="text-on-primary">
      <q-resize-observer @resize="({ height }) => setBar('footer', height)" />
      <!-- No room for a section's own pages: its tab stays lit on them, and on a thread opened from it. -->
      <q-tabs dense align="justify" :model-value="lit" :aria-label="t('Navigation')" @update:model-value="relight">
        <q-route-tab
          v-for="item in nav"
          :key="item.to"
          :name="item.to"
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
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import appIcon from "src/assets/app-icon.svg";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { useQuasar } from "quasar";
import { useSessionStore } from "stores/session";
import { useComposerStore } from "stores/composer";
import { useSettingsStore } from "stores/settings";
import { useChatStore } from "stores/chat";
import { useModulesStore } from "stores/modules";
import { useRoute, useRouter } from "vue-router";
import { applyUpdate, setBusy, setIdleCheck, state as update } from "src/services/app-update.js";
import { useLogout } from "src/composables/logout.js";
import NavRail from "components/NavRail.vue";
import OutboxBadge from "components/OutboxBadge.vue";
import NotificationsButton from "components/NotificationsButton.vue";
import WhatsNewDialog from "components/WhatsNewDialog.vue";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { useNavSection } from "src/composables/nav-section.js";
import { isThreadPath } from "src/composables/thread-scroll.js";
import { shouldShowAfterUpdate } from "src/utils/changelog.js";
import ICONS from "src/icons.js";

/**
 * The signed-in app shell: a header with the outbox badge and the account
 * menu, and Feed / Ask Iris / Settings navigation as bottom tabs on narrow
 * screens, or beside the page above `$q.screen.gt.xs` (600px). The feed's own button composes.
 */
export default defineComponent({
  name: "AppLayout",
  components: { NavRail, OutboxBadge, NotificationsButton, WhatsNewDialog },
  setup() {
    const { t } = useI18n();
    const irisName = useIrisName();
    const $q = useQuasar();
    const session = useSessionStore();
    const { loggingOut, logout } = useLogout();

    const wide = computed(() => $q.screen.gt.xs);
    // --jot-header-height and --jot-footer-height: what the fixed bars cover.
    const setBar = (bar, height) => document.documentElement.style.setProperty(`--jot-${bar}-height`, `${height}px`);
    watch(wide, (now) => {
      if (now) setBar("footer", 0);
    }, { immediate: true });
    const modules = useModulesStore();
    const nav = computed(() => [
      { to: "/", icon: ICONS.feed, label: t("Feed"), threads: true },
      ...(session.canChat ? [{ to: "/chat", icon: ICONS.chat, label: t("askIris", { name: irisName.value }), threads: true }] : []),
      ...modules.available.map(({ nav: { to, icon, label, pages = [] } }) => ({
        to, icon, label: t(label), threads: true, pages: pages.map((page) => ({ ...page, label: t(page.label) })),
      })),
      { to: "/settings", icon: ICONS.settings, label: t("Settings") },
      ...(session.isAdmin ? [{ to: "/admin", icon: ICONS.admin, label: t("Admin") }] : []),
    ]);

    const { section, stop } = useNavSection(nav);
    onBeforeUnmount(stop);
    // QTabs lights only the tab whose route is open, and clears the others itself: put the section's back.
    const lit = ref(section.value);
    watch(section, (now) => (lit.value = now), { flush: "sync" });
    async function relight(name) {
      lit.value = name;
      await nextTick();
      lit.value = section.value;
    }
    const settings = useSettingsStore();
    // Names beside the icons, until told otherwise, where the page keeps its full width.
    const full = computed(() => (settings.nav === "auto" ? $q.screen.gt.sm : settings.nav === "full"));

    // The node's host (`jot.example.org`), as the account menu names it.
    const nodeHost = computed(() => {
      try {
        return session.nodeUrl ? new URL(session.nodeUrl).host : "";
      } catch {
        return "";
      }
    });

    // A new version waits while a reload would lose something: a stake or a
    // chat run under way, or an open dialog (its state is in the route's hash).
    const route = useRoute();
    // Asked for once signed in, and again on the next page while one could not be reached.
    watch(
      () => [session.status, session.speakerId, route.path],
      () => {
        if (session.status === "authenticated") modules.load();
      },
      { immediate: true }
    );
    // A module's page keeps what is typed on it to itself, so another account
    // gets a new page, or none where its server offers it nothing. A session
    // that ends and comes back for the same account keeps the page.
    const router = useRouter();
    const owner = ref("");
    watch(
      () => session.speakerId && `${session.nodeUrl}\n${session.speakerId}`,
      async (now) => {
        if (!now) return;
        const before = owner.value;
        owner.value = now;
        const { module } = route.meta;
        if (before && before !== now && module && !(await modules.supports(module)) && owner.value === now && route.meta.module === module) router.replace("/");
      },
      { immediate: true }
    );
    const pageOwner = computed(() => (route.meta.module ? owner.value : undefined));
    const composer = useComposerStore();
    const chat = useChatStore();
    setBusy(() => composer.staking || composer.reviewing || chat.running || Boolean(route.hash));

    // In view, it reloads by itself only where someone reads (the feed or a
    // thread) and has typed nothing since coming to the page.
    let typed = false;
    const onInput = () => (typed = true);
    window.addEventListener("input", onInput, true);
    onBeforeUnmount(() => {
      window.removeEventListener("input", onInput, true);
      setIdleCheck(null);
    });
    watch(() => route.path, () => (typed = false));
    setIdleCheck(() => !typed && (route.path === "/" || isThreadPath(route.path)));

    // What's new, opened from Settings or once after an update brings releases
    // this browser hasn't seen.
    const { open: whatsNew, setOpen: setWhatsNew } = useRouteDialog("whats-new");
    onMounted(async () => {
      await settings.load();
      if (shouldShowAfterUpdate(settings.whatsNewAfterUpdate)) setWhatsNew(true);
    });

    return { t, pageOwner, irisName, appIcon, icons: ICONS, session, wide, setBar, nav, section, lit, relight, full, settings, loggingOut, logout, nodeHost, update, applyUpdate, whatsNew, setWhatsNew };
  },
});
</script>

<style scoped>
.app-update {
  z-index: 3;
}
.app-update__banner {
  max-width: min(92vw, 420px);
}
</style>

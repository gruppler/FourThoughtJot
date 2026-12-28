<template>
  <q-page class="admin-shell q-pa-md">
    <div class="row no-wrap items-start admin-shell__body">
      <nav v-if="wide" data-test="admin-nav" class="admin-shell__nav" :aria-label="t('Admin')">
        <q-list bordered class="admin-shell__list">
          <q-item
            v-for="page in pages"
            :key="page.name"
            :to="page.to"
            :active="page.current"
            :aria-current="page.current ? 'page' : undefined"
            clickable
            dense
            class="admin-shell__nav-item"
          >
            <q-item-section avatar>
              <q-icon :name="page.icon" />
            </q-item-section>
            <q-item-section>{{ page.label }}</q-item-section>
            <q-item-section v-if="page.badge !== null" side>
              <q-badge :data-test="`admin-badge-${page.name}`" color="primary" text-color="on-primary" :rounded="page.badge === ''" :label="page.badge" :aria-label="page.badgeLabel" />
            </q-item-section>
          </q-item>
        </q-list>
      </nav>

      <div class="col admin-shell__main jot-stack">
        <!-- A phone at `/admin`: only the list of pages. -->
        <template v-if="!wide && !current">
          <div class="text-h5">{{ t("Admin") }}</div>
          <q-list data-test="admin-list" bordered separator class="admin-shell__list">
            <q-item v-for="page in pages" :key="page.name" :to="page.to" clickable>
              <q-item-section avatar>
                <q-icon :name="page.icon" />
              </q-item-section>
              <q-item-section>{{ page.label }}</q-item-section>
              <q-item-section v-if="page.badge !== null" side>
                <q-badge :data-test="`admin-badge-${page.name}`" color="primary" text-color="on-primary" :rounded="page.badge === ''" :label="page.badge" :aria-label="page.badgeLabel" />
              </q-item-section>
              <q-item-section side>
                <q-icon :name="icons.keyboard_arrow_right" />
              </q-item-section>
            </q-item>
          </q-list>
        </template>

        <template v-else-if="current">
          <div class="row items-center no-wrap admin-shell__header">
            <q-btn v-if="!wide" data-test="admin-back" flat round dense class="jot-square44" to="/admin" :icon="icons.arrow_left" :aria-label="t('Back')">
              <q-tooltip>{{ t("Back") }}</q-tooltip>
            </q-btn>
            <div data-test="admin-heading" class="text-h5">{{ current.label }}</div>
          </div>
          <router-view />
        </template>
      </div>
    </div>
  </q-page>
</template>

<script>
import { computed, defineComponent, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useQuasar } from "quasar";
import { useRoute, useRouter } from "vue-router";
import ICONS from "src/icons.js";
import { useIrisName } from "src/composables/iris-name.js";
import { useNotificationsStore } from "stores/notifications";
import { useAdminStore } from "stores/admin";
import { ADMIN_EVENTS } from "src/utils/notification.js";
import { ADMIN_PAGES } from "./pages.js";

/**
 * The node's administration, for administrators, split into the pages of
 * `ADMIN_PAGES`. Wider than a phone, a side list of the pages sits beside
 * the open one, and `/admin` opens Node. On a phone, `/admin` is only the
 * list, and each page has a way back to it. `?notification=` marks that
 * notification read, whichever page it opens.
 */
export default defineComponent({
  name: "AdminShell",
  setup() {
    const { t } = useI18n();
    const $q = useQuasar();
    const route = useRoute();
    const router = useRouter();
    const notifications = useNotificationsStore();
    const irisName = useIrisName();
    const admin = useAdminStore();

    // What waits on a page: a number, or on Node, a dot ('') for a ready update.
    // `badge` is null when nothing does.
    const badgeOf = (name) => {
      if (name === "network" && admin.requests) {
        return { badge: String(admin.requests), badgeLabel: t("requestsWaiting", { count: admin.requests }, admin.requests) };
      }
      if (name === "approvals" && admin.approvals) {
        return { badge: String(admin.approvals), badgeLabel: t("approvalsWaiting", { count: admin.approvals }, admin.approvals) };
      }
      if (name === "node" && admin.updateReady) return { badge: "", badgeLabel: t("An update is ready") };
      return { badge: null, badgeLabel: undefined };
    };

    const wide = computed(() => $q.screen.gt.xs);
    const pages = computed(() => ADMIN_PAGES.map(({ name, label, icon }) => ({
      name,
      icon,
      to: `/admin/${name}`,
      // Iris goes by the name this node gives it.
      label: name === "iris" ? irisName.value : t(label),
      current: route.name === `admin-${name}`,
      ...badgeOf(name),
    })));
    const current = computed(() => pages.value.find((page) => page.current) ?? null);

    // Wider than a phone there is no list page to show, so `/admin` opens Node.
    watch([() => route.name, wide], ([name, isWide]) => {
      if (isWide && name === "admin") router.replace({ path: "/admin/node", query: route.query });
    }, { immediate: true });

    // The counts are read when the shell opens, and again when an
    // administrator's notification arrives, since that is what changes them.
    admin.refresh();
    watch(() => notifications.incoming.filter((item) => ADMIN_EVENTS.has(item.event)).length, () => admin.refresh());

    watch(() => route.query.notification, (marked) => {
      if (!marked) return;
      const item = notifications.incoming.find((i) => i.id === marked) ?? { id: marked, direction: "in" };
      notifications.setStatus(item, "read");
    }, { immediate: true });

    return { t, icons: ICONS, wide, pages, current };
  },
});
</script>

<style scoped>
.admin-shell__body {
  gap: 24px;
  max-width: 800px;
  margin: 0 auto;
}
/* Wide enough for the longest label with a two-digit count, so the page
   beside it does not shift when a count arrives. */
.admin-shell__nav {
  flex: 0 0 200px;
  position: sticky;
  /* Below the app's header, which covers the top of the page. */
  top: calc(var(--jot-header-height, 50px) + 16px);
}
.admin-shell__nav-item[aria-current="page"] {
  background: var(--jot-surface-tint);
}
.admin-shell__main {
  max-width: 560px;
  min-width: 0;
  margin: 0 auto;
}
.admin-shell__header {
  gap: 4px;
}
/* Opaque, so an item's hover tint never sits on the page texture. */
.admin-shell__list {
  background: var(--jot-surface);
  border-radius: 6px;
  overflow: hidden;
}
</style>

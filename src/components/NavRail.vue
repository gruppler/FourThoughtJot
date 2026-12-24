<template>
  <div class="nav-rail column no-wrap full-height">
    <q-list class="col scroll" :aria-label="t('Navigation')">
      <template v-for="item in nav" :key="item.to">
        <q-item
          data-test="rail-item"
          clickable
          :to="item.to"
          :active="item.to === section"
          :aria-current="current(item) ? 'page' : item.to === section ? 'true' : undefined"
        >
          <q-item-section avatar><q-icon :name="item.icon" /></q-item-section>
          <q-item-section>{{ item.label }}</q-item-section>
          <q-tooltip v-if="!full" anchor="center right" self="center left">{{ item.label }}</q-tooltip>
        </q-item>
        <!-- With room for words, the open section shows its pages, and the thread opened from it. -->
        <template v-if="full && item.to === section">
          <q-item
            v-for="page in pagesOf(item)"
            :key="page.to"
            data-test="rail-page"
            class="nav-rail__page"
            clickable
            :to="page.to"
            :active="page.current"
            :aria-current="page.current ? 'page' : undefined"
          >
            <q-item-section avatar><q-icon :name="page.icon" size="20px" /></q-item-section>
            <q-item-section>{{ page.label }}</q-item-section>
          </q-item>
        </template>
      </template>
    </q-list>
    <q-item data-test="rail-toggle" class="nav-rail__toggle" clickable tag="button" type="button" :aria-expanded="String(full)" :aria-label="toggleLabel" @click="$emit('toggle')">
      <q-item-section avatar><q-icon :name="full ? icons.keyboard_arrow_left : icons.keyboard_arrow_right" /></q-item-section>
      <q-item-section>{{ t("Collapse") }}</q-item-section>
      <q-tooltip v-if="!full" anchor="center right" self="center left">{{ toggleLabel }}</q-tooltip>
    </q-item>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { isWithin } from "src/composables/nav-section.js";
import { isThreadPath } from "src/composables/thread-scroll.js";
import ICONS from "src/icons.js";

/** The navigation beside the page: icons only, or `full`, with names and the open section's own pages. */
export default defineComponent({
  name: "NavRail",
  props: {
    // `{ to, icon, label, pages? }` each; `pages` are `{ to, icon, label }`.
    nav: { type: Array, required: true },
    // The `to` of the entry the open page belongs to (`useNavSection`).
    section: { type: String, default: null },
    full: { type: Boolean, default: false },
  },
  emits: ["toggle"],
  setup(props) {
    const { t } = useI18n();
    const route = useRoute();
    const pagesOf = (item) => [
      ...(item.pages ?? []).map((page) => ({ ...page, current: isWithin(route.path, page.to) })),
      ...(isThreadPath(route.path) ? [{ to: route.fullPath, icon: ICONS.thread, label: t("Thread"), current: true }] : []),
    ];
    // The entry's own page, or in the narrow rail, one it has no room to name.
    const current = (item) => item.to === props.section && !(props.full && pagesOf(item).some((page) => page.current));
    const toggleLabel = computed(() => t(props.full ? "Collapse navigation" : "Expand navigation"));
    return { t, icons: ICONS, pagesOf, current, toggleLabel };
  },
});
</script>

<style scoped>
.nav-rail__page {
  min-height: 44px;
  padding-left: 32px;
}
.nav-rail__page[aria-current="page"] {
  background: var(--jot-surface-tint);
}
.nav-rail__toggle {
  width: 100%;
  flex: none;
  border: 0;
  /* translucent-ok: on the drawer */
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
}
</style>

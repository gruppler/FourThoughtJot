<template>
  <div class="feed-filters row items-center">
    <q-input
      data-test="q"
      class="feed-filters__search"
      :model-value="q"
      :label="t('Search')"
      type="search"
      dense
      outlined
      clearable
      @update:model-value="search"
    >
      <template #prepend><q-icon :name="icons.search" /></template>
    </q-input>
    <q-select
      v-for="select in selects"
      :key="select.name"
      :data-test="select.name"
      class="feed-filters__select"
      :class="[`feed-filters__select--${select.name}`, { 'feed-filters__select--active': select.active }]"
      :model-value="filters[select.name]"
      :options="select.options"
      :aria-label="select.label"
      emit-value
      map-options
      dense
      outlined
      options-dense
      @update:model-value="(value) => $emit('change', { [select.name]: value })"
    />
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DEFAULT_FILTERS, useFeedStore } from "stores/feed";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import ICONS from "src/icons.js";

const SEARCH_DELAY = 300;

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * The feed's search box and its type, domain, tier and source selects, in one
 * row that wraps on narrow screens. Each change emits `change` with a patch
 * for `feed.setFilters`; the search waits for 300 ms without typing. A select
 * away from its default is outlined in the primary colour. Peer sources are
 * offered only when the node lists peers.
 */
export default defineComponent({
  name: "FeedFilters",
  props: {
    filters: { type: Object, required: true },
  },
  emits: ["change"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const feed = useFeedStore();

    const q = ref(props.filters.q);
    let timer = null;
    const search = (value) => {
      q.value = value ?? "";
      clearTimeout(timer);
      timer = setTimeout(() => emit("change", { q: q.value }), SEARCH_DELAY);
    };
    onBeforeUnmount(() => clearTimeout(timer));
    // A search set from outside (such as a store reset) replaces any pending one.
    watch(
      () => props.filters.q,
      (value) => {
        clearTimeout(timer);
        q.value = value;
      }
    );

    const options = (all, values) => [
      { value: "", label: t(all) },
      ...values.map((value) => ({ value, label: t(capitalize(value)) })),
    ];

    const selects = computed(() =>
      [
        { name: "type", label: t("Type"), options: options("All types", ALLOWED_TYPES) },
        { name: "domain", label: t("Domain"), options: options("All domains", ALLOWED_DOMAINS) },
        { name: "tier", label: t("Tier"), options: options("All tiers", ALLOWED_TIERS) },
        {
          name: "source",
          label: t("Source"),
          options: [
            { value: "all", label: t("Everyone") },
            { value: "mine", label: t("Mine") },
            ...feed.peers.map((peer) => ({ value: { peer: peer.node_id }, label: peer.name || peer.node_id })),
          ],
        },
      ].map((select) => ({ ...select, active: props.filters[select.name] !== DEFAULT_FILTERS[select.name] }))
    );

    return { t, icons: ICONS, q, search, selects };
  },
});
</script>

<style lang="scss" scoped>
.feed-filters {
  gap: 8px;
}
.feed-filters__search {
  flex: 1 1 200px;
  min-width: 200px;
}
.feed-filters__select {
  flex: 0 0 auto;
}
.feed-filters__select :deep(.q-field__control) {
  padding: 0 4px 0 10px;
}
.feed-filters__select--type,
.feed-filters__select--source {
  width: 116px;
}
.feed-filters__select--domain {
  width: 128px;
}
.feed-filters__select--tier {
  width: 108px;
}
.feed-filters__select--active :deep(.q-field__control:before) {
  border-color: var(--jot-primary-ink);
  border-width: 1px;
}
.feed-filters__select--active :deep(.q-field__native) {
  color: var(--jot-primary-ink);
}
@media (max-width: 599.98px) {
  .feed-filters__search {
    flex-basis: 100%;
  }
  .feed-filters__select.feed-filters__select {
    flex: 1 1 calc(50% - 4px);
    width: auto;
  }
}
</style>

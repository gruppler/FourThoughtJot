<template>
  <div class="feed-filters column q-gutter-sm">
    <q-input
      data-test="q"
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
    <div class="row q-col-gutter-sm">
      <div v-for="select in selects" :key="select.name" class="col-6 col-sm-3">
        <q-select
          :data-test="select.name"
          :model-value="filters[select.name]"
          :options="select.options"
          :label="select.label"
          emit-value
          map-options
          dense
          outlined
          @update:model-value="(value) => $emit('change', { [select.name]: value })"
        />
      </div>
    </div>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useFeedStore } from "stores/feed";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import ICONS from "src/icons.js";

const SEARCH_DELAY = 300;

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * The feed's search box and its type, domain, tier and source selects. Each
 * change emits `change` with a patch for `feed.setFilters`; the search waits
 * for 300 ms without typing. Peer sources are offered only when the node
 * lists peers.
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

    const selects = computed(() => [
      { name: "type", label: t("Type"), options: options("All types", ALLOWED_TYPES) },
      { name: "domain", label: t("Domain"), options: options("All domains", ALLOWED_DOMAINS) },
      { name: "tier", label: t("Tier"), options: options("All tiers", ALLOWED_TIERS) },
      {
        name: "source",
        label: t("Source"),
        options: [
          { value: "all", label: t("All") },
          { value: "mine", label: t("Mine") },
          ...feed.peers.map((peer) => ({ value: { peer: peer.node_id }, label: peer.name || peer.node_id })),
        ],
      },
    ]);

    return { t, icons: ICONS, q, search, selects };
  },
});
</script>

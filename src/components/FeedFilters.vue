<template>
  <div class="feed-filters column">
    <div class="feed-filters__bar row items-center">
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
      <q-btn-group
        data-test="filter-buttons"
        outline
        class="feed-filters__group"
      >
        <q-btn
          v-for="select in selects"
          :key="select.name"
          :data-test="select.name"
          class="feed-filters__select"
          :class="[
            `feed-filters__select--${select.name}`,
            { 'feed-filters__select--active': select.active },
          ]"
          :outline="!select.active"
          :unelevated="select.active"
          :color="select.active ? 'primary' : 'grey-7'"
          :text-color="select.active ? 'on-primary' : undefined"
          :icon="select.icon"
          :aria-label="select.summary"
        >
          <q-tooltip>{{ select.summary }}</q-tooltip>
          <q-menu anchor="bottom right" self="top right">
            <q-list
              :data-test="`${select.name}-options`"
              class="feed-filters__options"
            >
              <q-item
                v-for="option in select.options"
                :key="JSON.stringify(option.value)"
                v-close-popup
                clickable
                :data-test="`${select.name}-option`"
                :active="option.selected"
                active-class="feed-filters__option--selected"
                @click="
                  $emit(
                    'change',
                    option.patch ?? { [select.name]: option.value }
                  )
                "
              >
                <q-item-section avatar>
                  <q-icon :name="option.icon ?? select.default" />
                </q-item-section>
                <q-item-section>{{ option.label }}</q-item-section>
              </q-item>
              <template v-if="select.actions">
                <q-separator />
                <q-item
                  v-for="action in select.actions"
                  :key="action.name"
                  v-close-popup
                  clickable
                  :data-test="action.name"
                  @click="action.run"
                >
                  <q-item-section avatar>
                    <q-icon :name="action.icon" />
                  </q-item-section>
                  <q-item-section>{{ action.label }}</q-item-section>
                </q-item>
              </template>
            </q-list>
          </q-menu>
        </q-btn>
        <q-btn
          data-test="timeline"
          class="feed-filters__select"
          :class="{ 'feed-filters__select--active': timelineActive }"
          :outline="!timelineActive"
          :unelevated="timelineActive"
          :color="timelineActive ? 'primary' : 'grey-7'"
          :text-color="timelineActive ? 'on-primary' : undefined"
          :icon="icons.timeline"
          :aria-label="timelineSummary"
          @click="opened"
        >
          <q-tooltip>{{ timelineSummary }}</q-tooltip>
          <q-menu anchor="bottom right" self="top right">
            <timeline-range
              :min="feed.range?.min"
              :max="feed.range?.max"
              :date-start="filters.dateStart"
              :date-end="filters.dateEnd"
              @change="(patch) => $emit('change', patch)"
            />
          </q-menu>
        </q-btn>
      </q-btn-group>
      <slot />
    </div>
    <q-chip
      v-if="filters.speaker"
      data-test="speaker-filter"
      class="feed-filters__speaker self-start"
      removable
      color="primary"
      text-color="on-primary"
      :icon="icons.speaker"
      :label="
        t('speakerFilter', { name: speakerName(filters.speakerName || filters.speaker) })
      "
      :remove-aria-label="t('Show everyone')"
      @remove="$emit('change', { speaker: '', speakerName: '' })"
    />
    <speaker-group-dialog
      :model-value="groupOpen"
      :group="editing"
      @update:model-value="setGroupOpen"
      @saved="saved"
      @deleted="deleted"
    />
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DEFAULT_FILTERS, useFeedStore } from "stores/feed";
import {
  ALLOWED_DOMAINS,
  ALLOWED_TIERS,
  ALLOWED_TYPES,
} from "src/constants/fourthought.js";
import ICONS from "src/icons.js";
import TimelineRange from "components/TimelineRange.vue";
import SpeakerGroupDialog from "components/SpeakerGroupDialog.vue";
import { useSpeakerGroupsStore } from "stores/speaker-groups";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { speakerName } from "src/utils/speaker-name.js";

const SEARCH_DELAY = 300;

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * The feed's search box and, beside it, a group of icon buttons for type,
 * domain, tier and source, each with a menu of the choices. Each change emits
 * `change` with a patch for `feed.setFilters`; the search waits for 300 ms
 * without typing. A filter away from its default fills its button in the
 * primary colour and shows the chosen option's icon; its tooltip and label
 * name the filter and its value. Peer sources are offered only when the node
 * lists peers. The timeline button opens Rhizome's date range over the
 * source's own first and last thoughts.
 */
export default defineComponent({
  name: "FeedFilters",
  components: { TimelineRange, SpeakerGroupDialog },
  props: {
    filters: { type: Object, required: true },
  },
  emits: ["change"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const feed = useFeedStore();
    const groups = useSpeakerGroupsStore();
    // The menu lists the groups; a failed read leaves them out.
    groups.load().catch(() => {});
    const { open: groupOpen, setOpen: setGroupOpen } =
      useRouteDialog("speaker-group");
    const editing = ref(null);
    const groupPatch = (group) => ({
      source: "all",
      group,
      speaker: "",
      speakerName: "",
    });
    function openGroup(group) {
      editing.value = group;
      setGroupOpen(true);
    }
    // The dialog closes first; a filter change waits for its Back, or that Back would undo it.
    async function saved(group) {
      await setGroupOpen(false);
      if (group) emit("change", groupPatch(group.id));
    }
    async function deleted(id) {
      await setGroupOpen(false);
      if (props.filters.group === id) emit("change", { group: "" });
    }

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

    const options = (all, values, icon) => [
      { value: "", label: t(all) },
      ...values.map((value) => ({
        value,
        label: t(capitalize(value)),
        icon: icon(value),
      })),
    ];
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    const selects = computed(() =>
      [
        {
          name: "type",
          label: t("Type"),
          default: ICONS.category,
          options: options("All types", ALLOWED_TYPES, (v) => ICONS[v]),
        },
        {
          name: "domain",
          label: t("Domain"),
          default: ICONS.domain,
          options: options(
            "All domains",
            ALLOWED_DOMAINS,
            (v) => ICONS[`domain_${v}`]
          ),
        },
        {
          name: "tier",
          label: t("Tier"),
          default: ICONS.tier,
          options: options("All tiers", ALLOWED_TIERS, (v) => ICONS[v]),
        },
        {
          name: "source",
          label: t("Source"),
          default: ICONS.source,
          // A group is a source of its own here, as in Rhizome's speaker menu.
          value: props.filters.group
            ? { group: props.filters.group }
            : props.filters.source,
          options: [
            {
              value: "all",
              label: t("Everyone"),
              patch: { source: "all", group: "" },
            },
            // Without peers, everyone is this node.
            ...(feed.peers.length
              ? [
                  {
                    value: "node",
                    label: t("This node"),
                    icon: ICONS.node,
                    patch: { source: "node", group: "" },
                  },
                ]
              : []),
            {
              value: "mine",
              label: t("Mine"),
              icon: ICONS.speaker,
              patch: { source: "mine", group: "" },
            },
            ...groups.groups.map((group) => ({
              value: { group: group.id },
              label: group.name,
              icon: ICONS.group,
              patch: groupPatch(group.id),
            })),
            ...feed.peers.map((peer) => ({
              value: { peer: peer.node_id },
              label: peer.name || peer.node_id,
              icon: ICONS.remote,
              patch: { source: { peer: peer.node_id }, group: "" },
            })),
          ],
          actions: [
            {
              name: "group-custom",
              label: t("Custom…"),
              icon: ICONS.add,
              run: () => openGroup(null),
            },
            ...(props.filters.group && groups.byId(props.filters.group)
              ? [
                  {
                    name: "group-edit",
                    label: t("Edit group…"),
                    icon: ICONS.edit,
                    run: () => openGroup(groups.byId(props.filters.group)),
                  },
                ]
              : []),
          ],
        },
      ].map((select) => {
        const value =
          "value" in select ? select.value : props.filters[select.name];
        const options = select.options.map((option) => ({
          ...option,
          selected: same(option.value, value),
        }));
        const chosen = options.find((option) => option.selected) ?? options[0];
        return {
          ...select,
          options,
          active: !same(value, DEFAULT_FILTERS[select.name]),
          icon: chosen.icon ?? select.default,
          summary: t("filterSummary", {
            filter: select.label,
            value: chosen.label,
          }),
        };
      })
    );

    const timelineActive = computed(() =>
      Boolean(props.filters.dateStart || props.filters.dateEnd)
    );
    const timelineSummary = computed(() =>
      timelineActive.value
        ? t("timelineSummary", {
            start: props.filters.dateStart || t("the start"),
            end: props.filters.dateEnd || t("today"),
          })
        : t("Timeline: all time")
    );
    // The range of the source shown, read when the menu opens.
    const opened = () => feed.loadRange();

    return {
      speakerName,
      t,
      icons: ICONS,
      feed,
      q,
      search,
      selects,
      timelineActive,
      timelineSummary,
      opened,
      groupOpen,
      setGroupOpen,
      editing,
      saved,
      deleted,
    };
  },
});
</script>

<style lang="scss" scoped>
.feed-filters,
.feed-filters__bar {
  gap: 8px;
}
.feed-filters__search {
  flex: 1 1 120px;
  min-width: 120px;
}
.feed-filters__group {
  flex: 0 0 auto;
  height: 40px;
}
.feed-filters__select {
  padding: 0 10px;
}
.feed-filters__option--selected {
  color: var(--jot-primary-ink);
  font-weight: 500;
}
@media (max-width: 599.98px) {
  .feed-filters__select {
    padding: 0 7px;
  }
}
</style>

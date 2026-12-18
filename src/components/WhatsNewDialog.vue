<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open) => $emit('update:modelValue', open)" @show="markSeen">
    <q-card data-test="whats-new" class="whats-new" style="width: min(520px, 94vw)">
      <q-card-section class="row items-center no-wrap q-pb-sm">
        <div class="text-h6">{{ t("What's new") }}</div>
        <q-space />
        <q-btn v-close-popup flat round dense :icon="icons.close" :aria-label="t('Close')" />
      </q-card-section>
      <q-card-section class="q-pt-none jot-stack">
        <div v-if="!shown.length" data-test="whats-new-empty" class="text-body2 text-grey-7">
          {{ t("No releases yet.") }}
        </div>
        <section v-for="release in shown" :key="release.version" data-test="whats-new-release" class="whats-new__release">
          <div class="row items-baseline q-gutter-x-sm">
            <div class="text-subtitle1">{{ release.version }}</div>
            <div class="text-caption text-grey-7">{{ release.date }}</div>
            <q-badge v-if="release.isNew" data-test="whats-new-badge" color="primary" :label="t('New')" />
          </div>
          <ul class="whats-new__changes">
            <li v-for="(change, i) in release.changes" :key="i" data-test="whats-new-change" class="row no-wrap items-start q-gutter-x-sm">
              <q-icon :name="icons[change.type]" :aria-label="t(typeLabels[change.type])" size="xs" class="q-mt-xs" />
              <!-- eslint-disable-next-line vue/no-v-html -- sanitised by safeMarkdown -->
              <div class="whats-new__text col" v-html="safeMarkdown(change.description)" />
            </li>
          </ul>
        </section>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { compareVersions, markSeen, releases, seenAtLoad } from "src/utils/changelog.js";
import { safeMarkdown } from "src/utils/safe-markdown.js";

const TYPE_LABELS = { added: "Added", changed: "Changed", fixed: "Fixed", removed: "Removed" };

/**
 * Every release, newest first, with those newer than the version last seen
 * before this page load marked New. Opening it marks the running version seen.
 * `list` replaces src/changelog.json's releases, for tests.
 */
export default defineComponent({
  name: "WhatsNewDialog",
  props: {
    modelValue: { type: Boolean, default: false },
    list: { type: Array, default: undefined },
  },
  emits: ["update:modelValue"],
  setup(props) {
    const { t } = useI18n();
    const shown = computed(() => {
      const since = seenAtLoad();
      return releases(props.list).map((r) => ({ ...r, isNew: Boolean(since) && compareVersions(r.version, since) > 0 }));
    });
    return { t, icons: ICONS, shown, typeLabels: TYPE_LABELS, safeMarkdown, markSeen };
  },
});
</script>

<style scoped>
.whats-new__changes {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
}
.whats-new__changes li + li {
  margin-top: 4px;
}
.whats-new__text :deep(p) {
  margin: 0;
}
</style>

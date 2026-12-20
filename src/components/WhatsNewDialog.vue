<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open) => $emit('update:modelValue', open)" @show="markSeen">
    <q-card data-test="whats-new" class="whats-new column no-wrap" style="width: min(520px, 94vw)">
      <q-card-section class="row items-center no-wrap q-gutter-x-md">
        <q-icon :name="icons.whats_new" size="md" class="text-primary" />
        <div>
          <div class="text-h6">{{ t("What's new") }}</div>
          <div data-test="whats-new-version" class="text-caption text-grey-7">{{ t("Version {version}", { version }) }}</div>
        </div>
      </q-card-section>
      <q-separator />

      <div class="whats-new__body col scroll q-py-sm">
        <whats-new-release v-if="unreleased" :release="unreleased" highlight />

        <div v-if="!shown.length && !unreleased" data-test="whats-new-empty" class="text-center text-grey-7 q-pa-lg">
          {{ t("No releases yet.") }}
        </div>

        <template v-else>
          <section v-if="fresh.length" data-test="whats-new-fresh">
            <q-separator v-if="unreleased" class="q-my-sm" />
            <div class="text-overline text-primary q-mx-md">{{ t("New since your last update") }}</div>
            <whats-new-release v-for="release in fresh" :key="release.version" :release="release" :latest="release.version === latest" highlight />
          </section>

          <section v-if="previous.length" data-test="whats-new-previous">
            <q-separator class="q-mt-sm" />
            <q-expansion-item v-model="previousOpen" :icon="icons.previous_releases" :label="t('Previous releases')">
              <whats-new-release v-for="release in previous.slice(0, previousCount)" :key="release.version" :release="release" :latest="release.version === latest" />
              <div v-if="previousCount < previous.length" class="row justify-center q-my-md">
                <q-btn data-test="whats-new-more" outline no-caps color="primary" :label="t('Load more')" @click="previousCount += PAGE" />
              </div>
            </q-expansion-item>
          </section>
        </template>
      </div>

      <q-separator />
      <q-card-actions class="no-wrap">
        <q-checkbox
          data-test="whats-new-after-update"
          :model-value="settings.whatsNewAfterUpdate"
          :label="t('Show after every update')"
          dense
          @update:model-value="settings.setWhatsNewAfterUpdate"
        />
        <q-space />
        <q-btn v-close-popup data-test="whats-new-close" flat no-caps color="primary" :label="t('Close')" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { useSettingsStore } from "stores/settings";
import WhatsNewRelease from "components/WhatsNewRelease.vue";
import { APP_VERSION, compareVersions, markSeen, releases, seenAtLoad, unreleasedRelease } from "src/utils/changelog.js";

/** Previous releases listed at first, and added by each Load more. */
const PAGE = 5;

/**
 * What's new: the entries waiting in changelog/unreleased/ (dev and preview
 * builds), the releases new since the version last seen before this page
 * load, then the rest under Previous releases, five at a time and open when
 * nothing is new. The footer sets whether it opens after an update. Opening
 * it marks the running version seen. `list` and `entries` replace
 * src/changelog.json's releases and the waiting entries, for tests.
 */
export default defineComponent({
  name: "WhatsNewDialog",
  components: { WhatsNewRelease },
  props: {
    modelValue: { type: Boolean, default: false },
    list: { type: Array, default: undefined },
    entries: { type: Array, default: undefined },
  },
  emits: ["update:modelValue"],
  setup(props) {
    const { t } = useI18n();
    const settings = useSettingsStore();
    const shown = computed(() => {
      const since = seenAtLoad();
      return releases(props.list).map((r) => ({ ...r, isNew: Boolean(since) && compareVersions(r.version, since) > 0 }));
    });
    const fresh = computed(() => shown.value.filter((r) => r.isNew));
    const previous = computed(() => shown.value.filter((r) => !r.isNew));
    const latest = computed(() => shown.value[0]?.version ?? null);
    const unreleased = computed(() => unreleasedRelease(props.entries));

    const previousOpen = ref(false);
    const previousCount = ref(PAGE);
    // Each opening starts from the first page, folded away when something is new.
    watch(
      () => props.modelValue,
      (open) => {
        if (!open) return;
        previousOpen.value = !fresh.value.length;
        previousCount.value = PAGE;
      },
      { immediate: true },
    );

    return { t, icons: ICONS, version: APP_VERSION, settings, shown, fresh, previous, latest, unreleased, previousOpen, previousCount, PAGE, markSeen };
  },
});
</script>

<style scoped>
.whats-new {
  max-height: 90vh;
}
</style>

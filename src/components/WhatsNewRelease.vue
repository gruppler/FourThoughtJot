<template>
  <q-list dense data-test="whats-new-release" class="whats-new-release" :class="{ 'whats-new-release--highlight': highlight }">
    <q-item>
      <q-item-section>
        <q-item-label class="text-weight-bold row items-center q-gutter-x-sm">
          <span data-test="whats-new-release-version" :data-version="release.version">{{ t("Version {version}", { version: release.version }) }}</span>
          <q-badge v-if="release.unreleased" data-test="whats-new-unreleased" outline color="primary" :label="t('Unreleased')" />
          <q-badge v-else-if="latest" data-test="whats-new-latest" color="primary" text-color="on-primary" :label="t('Latest')" />
        </q-item-label>
      </q-item-section>
      <q-item-section v-if="date" side>
        <q-item-label data-test="whats-new-date" class="text-weight-bold">{{ date }}</q-item-label>
      </q-item-section>
    </q-item>
    <q-item v-for="(change, i) in release.changes" :key="i" data-test="whats-new-change" class="whats-new-release__change">
      <q-item-section avatar class="whats-new-release__icon">
        <q-icon :name="icons[change.type] || icons.changed" :aria-label="t(label(change))" size="20px">
          <q-tooltip>{{ t(label(change)) }}</q-tooltip>
        </q-icon>
      </q-item-section>
      <q-item-section>
        <!-- eslint-disable-next-line vue/no-v-html -- sanitised by safeMarkdown -->
        <div class="whats-new-release__text jot-selectable" v-html="safeMarkdown(change.description)" />
      </q-item-section>
    </q-item>
  </q-list>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { safeMarkdown } from "src/utils/safe-markdown.js";

const TYPE_LABELS = { added: "Added", changed: "Changed", fixed: "Fixed", removed: "Removed" };

/**
 * One release in What's new: its version, a Latest or Unreleased badge, its
 * date, and each change with its type's icon. `highlight` marks it with a bar
 * in the primary colour, for releases new since the last update.
 */
export default defineComponent({
  name: "WhatsNewRelease",
  props: {
    release: { type: Object, required: true },
    latest: { type: Boolean, default: false },
    highlight: { type: Boolean, default: false },
  },
  setup(props) {
    const { t, locale } = useI18n();
    const date = computed(() => {
      if (!props.release.date) return "";
      const parsed = new Date(`${props.release.date}T00:00:00`);
      return Number.isNaN(parsed.getTime())
        ? props.release.date
        : new Intl.DateTimeFormat(locale.value, { year: "numeric", month: "long", day: "numeric" }).format(parsed);
    });
    const label = (change) => TYPE_LABELS[change.type] || "Changed";
    return { t, icons: ICONS, date, label, safeMarkdown };
  },
});
</script>

<style scoped>
.whats-new-release {
  padding-left: 11px;
}
.whats-new-release--highlight {
  padding-left: 8px;
  border-left: 3px solid var(--jot-primary-ink);
}
.whats-new-release__icon {
  min-width: 36px;
}
/* A change that wraps stands apart from the next. */
.whats-new-release__change {
  padding-top: 4px;
  padding-bottom: 4px;
}
.whats-new-release__text :deep(p) {
  margin: 0;
}
</style>

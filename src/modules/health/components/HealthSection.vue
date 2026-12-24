<template>
  <transition :css="false" @enter="growIn" @leave="foldAway">
    <section v-if="show || failed.length" v-bind="$attrs" class="health-section" :aria-label="title">
      <div class="row items-center no-wrap health-section__head">
        <h2 class="col health-section__title text-subtitle1">{{ title }}</h2>
        <slot name="action" />
      </div>
      <div v-if="failed.length" data-test="section-error" class="health-section__error row items-center no-wrap" role="alert">
        <div class="col jot-selectable">{{ t("health.sectionFailed") }} <span class="text-grey-7">{{ failed[0].error.message }}</span></div>
        <q-btn data-test="section-retry" class="jot-h44" flat no-caps color="primary" :label="t('Retry')" @click="retry" />
      </div>
      <slot v-if="show" />
    </section>
  </transition>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { foldAway, growIn } from "src/utils/height-transition.js";
import { unanswered, useHealthStore } from "../stores/health.js";

/**
 * One part of the Health page, there only while it has something to `show`,
 * or when what it `needs` (sections of the health store) could not be read:
 * then it says so, with Retry, above what it still has. That Self-Health
 * cannot be reached at all is for the page to say, once.
 */
export default defineComponent({
  name: "HealthSection",
  // Attributes (as `data-test`) go to the section, not its transition.
  inheritAttrs: false,
  props: {
    title: { type: String, required: true },
    show: { type: Boolean, default: false },
    needs: { type: Array, default: () => [] },
  },
  setup(props) {
    const health = useHealthStore();
    const failed = computed(() =>
      props.needs.map((name) => ({ name, ...health.sections[name] })).filter((s) => s.error && !unanswered(s.error))
    );
    const retry = () => health.load(...failed.value.map((s) => s.name));
    return { t: useI18n().t, failed, retry, growIn, foldAway };
  },
});
</script>

<style scoped>
.health-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.health-section__head {
  min-height: 32px;
}
.health-section__title {
  margin: 0;
  line-height: 1.4;
}
.health-section__error {
  gap: 8px;
  padding: 4px 4px 4px 14px;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-radius: 8px;
  background: var(--jot-surface);
}
</style>

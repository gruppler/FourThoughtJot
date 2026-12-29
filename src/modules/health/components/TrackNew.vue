<template>
  <q-btn v-if="!open" data-test="track-new" class="jot-h44 self-start" outline no-caps color="primary" :icon="icons.add" :label="t('health.trackNew')" @click="open = true" />
  <q-card v-else flat bordered data-test="track-choices">
    <q-card-section class="track-new">
      <div class="row items-center no-wrap">
        <h2 class="col text-subtitle1 q-ma-none">{{ t("health.trackNew") }}</h2>
        <q-btn data-test="track-close" class="jot-h44" flat no-caps :label="t('Close')" @click="open = false" />
      </div>
      <template v-if="health.untracked.length">
        <div class="text-grey-7">{{ t("health.trackReady") }}</div>
        <div class="track-new__choices">
          <q-btn v-for="{ tag } in health.untracked" :key="tag" data-test="track-choice" :data-tag="tag" class="jot-h44" outline no-caps :label="nameOf(tag)" :to="pageOf(tag)" />
        </div>
      </template>
      <start-tracking :label="t('health.trackOther')" @started="$router.push(pageOf($event))" />
    </q-card-section>
  </q-card>
</template>

<script>
import { defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { useHealthStore } from "../stores/health.js";
import { nameOf } from "../words.js";
import StartTracking from "./StartTracking.vue";

const pageOf = (tag) => `/health/trends/${encodeURIComponent(tag)}`;

/** Leads to something to track that has no readings yet: one Self-Health knows, or one the person names. Its own page takes the reading. */
export default defineComponent({
  name: "TrackNew",
  components: { StartTracking },
  setup: () => ({ t: useI18n().t, health: useHealthStore(), icons: ICONS, open: ref(false), nameOf, pageOf }),
});
</script>

<style scoped>
.track-new {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.track-new__choices {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>

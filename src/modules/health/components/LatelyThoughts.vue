<template>
  <health-section data-test="lately" :title="t('health.lately')" :needs="['lately']" :show="entries.length > 0">
    <template #action>
      <q-btn data-test="lately-all" class="jot-h44" flat no-caps color="primary" :label="t('health.seeAll')" to="/health/thoughts" />
    </template>
    <health-thoughts :entries="entries" @staked="health.load('lately')" />
  </health-section>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useHealthStore } from "../stores/health.js";
import HealthSection from "./HealthSection.vue";
import HealthThoughts from "./HealthThoughts.vue";

const SHOWN = 5;

/** The person's own newest health thoughts, as in the feed, with the replies and votes on them. */
export default defineComponent({
  name: "LatelyThoughts",
  components: { HealthSection, HealthThoughts },
  setup() {
    const health = useHealthStore();
    const entries = computed(() => (health.data("lately") ?? []).slice(0, SHOWN));
    return { t: useI18n().t, health, entries };
  },
});
</script>

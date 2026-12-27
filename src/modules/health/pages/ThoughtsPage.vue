<template>
  <q-page class="health-thoughts q-pa-md jot-stack">
    <health-back />
    <h1 class="text-h5 q-ma-none">{{ t("health.thoughts") }}</h1>
    <health-thoughts v-if="thoughts.entries.length" data-test="thoughts" :entries="thoughts.entries" @staked="(entry) => thoughts.replied(entry.reply_to)" />
    <template v-if="thoughts.loading && !thoughts.entries.length">
      <thought-card-skeleton v-for="width in ['85%', '60%', '75%']" :key="width" :width="width" />
    </template>
    <div v-if="thoughts.done && !thoughts.entries.length" data-test="no-thoughts" class="text-grey-7">{{ t("health.noThoughts") }}</div>

    <div v-if="thoughts.error" data-test="thoughts-error" class="health-thoughts__error row items-center no-wrap" role="alert">
      <div class="col jot-selectable">{{ t("health.sectionFailed") }} <span class="text-grey-7">{{ thoughts.error.message }}</span></div>
      <q-btn data-test="thoughts-retry" class="jot-h44" flat no-caps color="primary" :label="t('Retry')" @click="thoughts.more()" />
    </div>
    <div v-else-if="thoughts.entries.length && !thoughts.done" ref="more" class="row justify-center">
      <q-btn data-test="load-more" class="jot-h44" flat color="primary" :label="t('Load more')" :loading="thoughts.loading" @click="thoughts.more()" />
    </div>
  </q-page>
</template>

<script>
import { defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ThoughtCardSkeleton from "components/ThoughtCardSkeleton.vue";
import HealthBack from "../components/HealthBack.vue";
import HealthThoughts from "../components/HealthThoughts.vue";
import { useOwnThoughtsStore } from "../stores/own-thoughts.js";

/** All of the person's own health thoughts and their Nurse's. They are Rhizome's: Self-Health isn't asked for anything. */
export default defineComponent({
  name: "ThoughtsPage",
  components: { HealthBack, HealthThoughts, ThoughtCardSkeleton },
  setup() {
    const thoughts = useOwnThoughtsStore();
    // Back from a thread finds the list as it was, and so its place in it. Any other way here reads it again.
    const returning = Boolean(globalThis.history?.state?.forward);
    if (!returning || !thoughts.entries.length) thoughts.load();

    // As in the feed: the next page loads as the button comes near the view.
    const more = ref(null);
    let observer = null;
    watch([more, () => thoughts.entries.length], ([el]) => {
      observer?.disconnect();
      observer = null;
      if (!el || typeof IntersectionObserver === "undefined") return;
      observer = new IntersectionObserver((seen) => { if (seen.some((item) => item.isIntersecting)) thoughts.more(); }, { rootMargin: "400px 0px" });
      observer.observe(el);
    }, { flush: "post" });
    onBeforeUnmount(() => observer?.disconnect());

    return { t: useI18n().t, thoughts, more };
  },
});
</script>

<style scoped>
.health-thoughts {
  max-width: var(--jot-column);
  margin: 0 auto;
}
.health-thoughts__error {
  gap: 8px;
  padding: 4px 4px 4px 14px;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-radius: 8px;
  background: var(--jot-surface);
}
</style>

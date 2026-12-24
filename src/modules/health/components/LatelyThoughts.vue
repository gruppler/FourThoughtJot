<template>
  <health-section data-test="lately" :title="t('health.lately')" :needs="['lately']" :show="entries.length > 0">
    <template #action>
      <q-btn data-test="lately-all" class="jot-h44" flat no-caps color="primary" :label="t('health.seeAll')" to="/?source=mine&domain=health" />
    </template>
    <div v-for="entry in entries" :key="entry.id">
      <thought-card
        :entry="entry"
        :references="references.of(entry)"
        :parent="references.parentOf(entry)"
        :reply-disabled="composer.staking"
        :active="isReplying(entry) ? 'reply' : isVoting(entry) ? 'vote' : null"
        @open="open(entry.id)"
        @open-reference="open"
        @reply="reply"
        @vote="vote"
      />
      <inline-actions :entry="entry" :voting="isVoting(entry)" :replying="isReplying(entry)" @staked="staked" @queued="closeReply" />
    </div>
  </health-section>
</template>

<script>
import { computed, defineComponent, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import InlineActions from "components/InlineActions.vue";
import ThoughtCard from "components/ThoughtCard.vue";
import { useInlineActions } from "src/composables/inline-actions.js";
import { useComposerStore } from "stores/composer";
import { useFeedReferencesStore } from "stores/feed-references";
import { useHealthStore } from "../stores/health.js";
import HealthSection from "./HealthSection.vue";

const SHOWN = 5;

/** The person's own newest health thoughts, as in the feed, with the replies and votes on them. */
export default defineComponent({
  name: "LatelyThoughts",
  components: { HealthSection, InlineActions, ThoughtCard },
  setup() {
    const router = useRouter();
    const health = useHealthStore();
    const references = useFeedReferencesStore();
    const entries = computed(() => (health.data("lately") ?? []).slice(0, SHOWN));
    watch(entries, (now) => references.read(now), { immediate: true });
    const open = (id) => router.push(`/t/${encodeURIComponent(id)}`);
    const { isReplying, isVoting, reply, vote, closeReply } = useInlineActions();
    function staked() {
      closeReply();
      health.load("lately");
    }
    return { t: useI18n().t, entries, references, composer: useComposerStore(), open, isReplying, isVoting, reply, vote, closeReply, staked };
  },
});
</script>

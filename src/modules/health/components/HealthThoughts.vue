<template>
  <div class="health-thoughts-list">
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
  </div>
</template>

<script>
import { defineComponent, watch } from "vue";
import { useRouter } from "vue-router";
import InlineActions from "components/InlineActions.vue";
import ThoughtCard from "components/ThoughtCard.vue";
import { useInlineActions } from "src/composables/inline-actions.js";
import { useComposerStore } from "stores/composer";
import { useFeedReferencesStore } from "stores/feed-references";

/** Health thoughts as the feed's cards, with replying and voting in place. `staked` carries a reply just staked. */
export default defineComponent({
  name: "HealthThoughts",
  components: { InlineActions, ThoughtCard },
  props: { entries: { type: Array, required: true } },
  emits: ["staked"],
  setup(props, { emit }) {
    const router = useRouter();
    const references = useFeedReferencesStore();
    watch(() => props.entries, (now) => references.read(now), { immediate: true });
    const open = (id) => router.push(`/t/${encodeURIComponent(id)}`);
    const { isReplying, isVoting, reply, vote, closeReply } = useInlineActions();
    function staked(entry) {
      closeReply();
      emit("staked", entry);
    }
    return { references, composer: useComposerStore(), open, isReplying, isVoting, reply, vote, closeReply, staked };
  },
});
</script>

<style scoped>
.health-thoughts-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>

<template>
  <q-page class="feed-page q-pa-md column q-gutter-md">
    <feed-filters :filters="feed.filters" @change="(patch) => feed.setFilters(patch)" />

    <q-banner v-if="feed.offline" data-test="offline" rounded class="bg-warning text-dark" role="status">
      <template #avatar><q-icon :name="icons.offline" /></template>
      {{ offlineMessage }}
    </q-banner>

    <q-banner v-if="feed.error" data-test="error" rounded class="bg-negative text-white" role="alert">
      <div class="text-weight-medium">{{ t("Could not load the feed") }}</div>
      <div>{{ feed.error.message }}</div>
      <template #action>
        <q-btn data-test="retry" flat color="white" :label="t('Retry')" @click="feed.retry()" />
      </template>
    </q-banner>

    <template v-if="feed.loading && !feed.ids.length">
      <q-card v-for="n in 3" :key="n" data-test="skeleton" flat bordered class="q-pa-md">
        <q-skeleton type="text" width="40%" />
        <q-skeleton type="text" />
        <q-skeleton type="text" width="70%" />
      </q-card>
    </template>

    <thought-card
      v-for="entry in feed.entries"
      :key="entry.id"
      :entry="entry"
      :peer-name="peerName(entry)"
      @open="open"
      @reply="reply"
      @vote="vote"
    />

    <div v-if="showEmpty" data-test="empty" class="text-center text-grey q-pa-lg">
      {{ filtered ? t("No thoughts match these filters") : t("No thoughts yet") }}
    </div>

    <div v-if="feed.nextCursor && !feed.loading" class="row justify-center">
      <q-btn
        data-test="load-more"
        flat
        color="primary"
        :label="t('Load more')"
        :loading="feed.loadingMore"
        @click="feed.loadMore()"
      />
    </div>

    <q-page-sticky position="bottom-right" :offset="[18, 18]">
      <q-btn
        data-test="compose"
        fab
        color="primary"
        text-color="on-primary"
        :icon="icons.edit"
        :aria-label="t('Compose')"
        @click="compose"
      >
        <q-tooltip anchor="center left" self="center right">{{ t("Compose") }}</q-tooltip>
      </q-btn>
    </q-page-sticky>

    <compose-dialog
      :model-value="composeOpen"
      @update:model-value="setOpen"
      @done="done"
      @dismissed="dismissed"
    />
  </q-page>
</template>

<script>
import { computed, defineComponent, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { DEFAULT_FILTERS, useFeedStore } from "stores/feed";
import { useComposerStore } from "stores/composer";
import FeedFilters from "components/FeedFilters.vue";
import ThoughtCard from "components/ThoughtCard.vue";
import ComposeDialog from "components/ComposeDialog.vue";
import { useComposeDialog } from "src/composables/compose-dialog.js";
import ICONS from "src/icons.js";

/**
 * The browse page: filters, the thought list with paging, and the loading,
 * empty, error and offline states. Opening a card goes to its thread, with
 * `?peer=` for a peer's thought; Vote opens the thread with `?vote=1`. The
 * Compose button and Reply open the compose dialog in place; `/compose`
 * renders this page with the dialog open. A stake from the dialog reloads
 * the list. A reply dismissed without a stake drops its target, so the next
 * compose is not a reply; the draft keeps the target across an unmount.
 */
export default defineComponent({
  name: "FeedPage",
  components: { FeedFilters, ThoughtCard, ComposeDialog },
  setup() {
    const { t } = useI18n();
    const router = useRouter();
    const feed = useFeedStore();
    const composer = useComposerStore();
    const { open: composeOpen, setOpen } = useComposeDialog();

    const filtered = computed(() =>
      Object.keys(DEFAULT_FILTERS).some((key) => feed.filters[key] !== DEFAULT_FILTERS[key])
    );
    const showEmpty = computed(
      () => !feed.loading && !feed.ids.length && !feed.error && !feed.offline
    );

    const offlineMessage = computed(() => {
      if (feed.ids.length) return t("offlineStale");
      return filtered.value ? t("offlineFiltered") : t("offlineEmpty");
    });
    const peerName = (entry) =>
      entry.remote ? feed.peers.find((peer) => peer.node_id === entry.peer_id)?.name ?? "" : "";

    const thread = (entry, extra = {}) => ({
      path: `/t/${encodeURIComponent(entry.id)}`,
      query: { ...(entry.remote ? { peer: entry.peer_id } : {}), ...extra },
    });

    const open = (entry) => router.push(thread(entry));
    const vote = (entry) => router.push(thread(entry, { vote: "1" }));
    let replying = false;
    const reply = (entry) => {
      composer.setReplyTarget(entry);
      replying = true;
      setOpen(true);
    };
    const compose = () => {
      replying = false;
      setOpen(true);
    };
    const done = () => {
      replying = false;
      feed.load();
    };
    const dismissed = () => {
      if (replying && !composer.staking) composer.setReplyTarget(null);
      replying = false;
    };

    onMounted(() => {
      feed.loadPeers();
      feed.load();
    });

    return {
      t,
      icons: ICONS,
      feed,
      filtered,
      showEmpty,
      offlineMessage,
      peerName,
      open,
      vote,
      reply,
      compose,
      done,
      dismissed,
      composeOpen,
      setOpen,
    };
  },
});
</script>

<style scoped>
.feed-page {
  max-width: 760px;
  margin: 0 auto;
  padding-bottom: 88px;
}
</style>

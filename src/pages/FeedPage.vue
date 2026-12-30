<template>
  <q-page class="feed-page q-pa-md jot-stack">
    <div
      ref="bar"
      data-test="filters-bar"
      class="feed-page__filters"
      :class="{ 'feed-page__filters--stuck': stuck }"
    >
      <feed-filters :filters="feed.filters" @change="changeFilters">
        <export-button
          class="feed-page__export"
          outline
          color="grey-7"
          padding="0 10px"
          :collect="exportFeed"
          :name="exportName"
          :label="t('Download these thoughts as CSV')"
        />
      </feed-filters>
      <transition name="feed-page__new" mode="out-in">
        <div v-if="feed.waiting.length" key="new" class="feed-page__new row justify-center">
          <q-btn
            data-test="show-new"
            rounded
            unelevated
            no-caps
            color="primary"
            text-color="on-primary"
            :icon="icons.arrow_up"
            :label="newLabel"
            @click="showNew"
          />
        </div>
        <div v-else-if="offered || resuming" key="continue" class="feed-page__new row justify-center">
          <q-btn
            data-test="continue"
            rounded
            unelevated
            no-caps
            color="primary"
            text-color="on-primary"
            :icon="icons.arrow_down"
            :label="continueLabel"
            :loading="resuming"
            @click="resume"
          />
        </div>
      </transition>
    </div>

    <q-banner v-if="feed.offline" data-test="offline" rounded class="bg-warning text-dark" role="status">
      <template #avatar><q-icon :name="icons.offline" /></template>
      {{ offlineMessage }}
    </q-banner>

    <q-banner v-if="feed.error" data-test="error" rounded class="bg-negative text-white" role="alert">
      <div class="text-weight-medium">{{ t("Could not load the feed") }}</div>
      <div class="jot-selectable">{{ feed.error.message }}</div>
      <template #action>
        <q-btn data-test="retry" flat color="white" :label="t('Retry')" @click="feed.retry()" />
      </template>
    </q-banner>

    <div v-if="feed.missing.length && !feed.error" data-test="missing" class="text-grey-7 text-caption" role="status">{{ missingMessage }}</div>

    <template v-if="feed.loading && !feed.ids.length">
      <thought-card-skeleton v-for="(width, n) in SKELETON_WIDTHS" :key="n" :width="width" />
    </template>

    <!-- Thoughts that arrive while the feed is open grow in; a load's appear at once. -->
    <transition-group :css="false" @enter="enter">
    <template v-for="entry in feed.entries" :key="entry.id">
    <!-- Between the new thoughts just put on top and those there before. -->
    <div
      v-if="entry.id === feed.firstRead"
      data-test="read-line"
      class="feed-page__read-line"
      role="separator"
      :aria-label="t('New thoughts above')"
    />
    <div
      class="feed-page__item"
      data-test="feed-item"
      :data-entry-id="String(entry.id)"
    >
      <thought-card
        :entry="entry"
        :peer-name="peerName(entry)"
        :new-replies="repliesSeen.isNew(entry)"
        :references="feedReferences.of(entry)"
        :parent="feedReferences.parentOf(entry)"
        :reply-disabled="composer.staking"
        :active="isReplying(entry) ? 'reply' : isVoting(entry) ? 'vote' : null"
        @open="open"
        @open-reference="(id) => openReference(entry, id)"
        @reply="reply"
        @vote="vote"
      />
      <inline-actions
        :entry="entry"
        :voting="isVoting(entry)"
        :replying="isReplying(entry)"
        @staked="staked"
        @queued="closeReply"
      />
    </div>
    </template>
    </transition-group>

    <div v-if="showEmpty" data-test="empty" class="text-center text-grey q-pa-lg">
      {{ filtered ? t("No thoughts match these filters") : t("No thoughts yet") }}
    </div>

    <div v-if="feed.nextCursor && !feed.loading" ref="more" class="row justify-center">
      <q-btn
        data-test="load-more"
        flat
        color="primary"
        :label="t('Load more')"
        :loading="feed.loadingMore"
        @click="feed.loadMore()"
      />
    </div>

    <!-- Hidden while a reply or vote is open under a card, whose buttons it would cover. -->
    <q-page-sticky position="bottom-right" :offset="[18, 18]">
      <q-btn
        v-show="!inlineOpen"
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
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useFeedListener } from "src/composables/feed-listener.js";
import { useI18n } from "vue-i18n";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import { DEFAULT_FILTERS, useFeedStore } from "stores/feed";
import { useComposerStore } from "stores/composer";
import { useRepliesSeenStore } from "stores/replies-seen";
import { useFeedReferencesStore } from "stores/feed-references";
import FeedFilters from "components/FeedFilters.vue";
import ThoughtCard from "components/ThoughtCard.vue";
import ThoughtCardSkeleton from "components/ThoughtCardSkeleton.vue";
import ComposeDialog from "components/ComposeDialog.vue";
import InlineActions from "components/InlineActions.vue";
import ExportButton from "components/ExportButton.vue";
import { csvName } from "src/utils/export-csv.js";
import { useInlineActions } from "src/composables/inline-actions.js";
import { useFeedVisit } from "src/composables/feed-visit.js";
import { useFeedScroll } from "src/composables/feed-scroll.js";
import { filtersFromQuery, queryFromFilters, sameFilters } from "src/utils/feed-query.js";
import { COMPOSE_PATH, useComposeDialog } from "src/composables/compose-dialog.js";
import ICONS from "src/icons.js";
import { useArrivals } from "src/composables/arrivals.js";
import { growIn } from "src/utils/height-transition.js";

/**
 * The browse page: filters, the thought list with paging, and the loading,
 * empty, error and offline states. Opening a card goes to its thread, with
 * `?peer=` for a peer's thought. Reply and Vote expand a composer or a vote
 * panel under the card, one of each at a time; pressing either again folds
 * it. The Compose button opens the compose dialog; `/compose` renders this
 * page with the dialog open, and a stake from it reloads the list. A reply
 * folded or left without a stake drops its target, so the next compose is
 * not a reply.
 */
export default defineComponent({
  name: "FeedPage",
  components: { FeedFilters, ThoughtCard, ThoughtCardSkeleton, ComposeDialog, InlineActions, ExportButton },
  setup() {
    const SKELETON_WIDTHS = ["60%", "85%", "45%"];
    const { t } = useI18n();
    const route = useRoute();
    const router = useRouter();
    const feed = useFeedStore();
    // A thought new to the list while it sat idle; another filter is another list.
    const arrivals = useArrivals(
      () => ({ key: JSON.stringify(feed.filters), ids: [...feed.ids], busy: feed.loading || feed.loadingMore }),
      "data-entry-id"
    );
    // The line above what was read before grows in along with them.
    const enter = (el, done) => (el.getAttribute("role") === "separator" ? growIn(el, done) : arrivals.enter(el, done));
    const repliesSeen = useRepliesSeenStore();
    // The thoughts each card cites, read as cards arrive, as in a thread.
    const feedReferences = useFeedReferencesStore();
    watch(() => feed.entries, (entries) => feedReferences.read(entries, feed.filters.source?.peer ?? null), { immediate: true });
    function openReference(entry, id) {
      const peer = entry.remote && String(id).startsWith("fourthought:stake:") ? entry.peer_id : null;
      router.push({ path: `/t/${encodeURIComponent(id)}`, query: peer ? { peer } : {} });
    }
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
    const missingMessage = computed(() =>
      t("feedMissing", { nodes: feed.missing.map((id) => feed.peers.find((peer) => peer.node_id === id)?.name || id).join(", ") })
    );
    const peerName = (entry) =>
      entry.remote ? feed.peers.find((peer) => peer.node_id === entry.peer_id)?.name ?? "" : "";

    const thread = (entry, extra = {}) => ({
      path: `/t/${encodeURIComponent(entry.id)}`,
      query: { ...(entry.remote ? { peer: entry.peer_id } : {}), ...extra },
    });

    const open = (entry) => router.push(thread(entry));
    const { replyingId, votingId, isReplying, isVoting, reply, vote, closeReply, abandonReply } = useInlineActions();
    const inlineOpen = computed(() => replyingId.value !== null || votingId.value !== null);

    function staked(entry) {
      const parent = feed.byId[entry.reply_to];
      if (parent) {
        const latest = parent.last_reply_at !== undefined ? { last_reply_at: entry.timestamp, last_activity: entry.timestamp } : {};
        feed.upsert({ ...parent, ...latest, reply_count: (parent.reply_count ?? 0) + 1 });
        // The reader's own reply is not news to them.
        repliesSeen.markSeen(parent.id);
      }
      closeReply();
    }

    // The dialog composes a new thought, never the reply open under a card.
    const compose = () => {
      abandonReply();
      setOpen(true);
    };
    const done = () => feed.load();
    const dismissed = () => {};

    // The route's query is the feed's filters, so a reload or a shared link
    // keeps them. A change replaces the history entry rather than stacking
    // one per filter: Back leaves the feed.
    function show(query) {
      const wanted = filtersFromQuery(query);
      if (sameFilters(wanted, feed.filters) && (feed.ids.length || feed.loading)) return;
      if (sameFilters(wanted, feed.filters)) feed.load();
      else feed.setFilters(wanted);
    }

    // Leaving for a thread or another page: a search typed a moment before
    // fires late, and its URL change would cancel the way out.
    let leaving = false;
    onBeforeRouteLeave(() => {
      leaving = true;
    });
    // A navigation that did not happen leaves the reader here.
    const stopLeaving = router.afterEach(() => {
      leaving = false;
    });
    onBeforeUnmount(stopLeaving);

    function changeFilters(patch) {
      if (leaving) return;
      const next = { ...feed.filters, ...patch };
      // A new source starts at its whole timeline, as in Rhizome; one other
      // than everyone drops the speaker or group too.
      if (patch.source !== undefined) {
        if (!("dateStart" in patch)) Object.assign(next, { dateStart: "", dateEnd: "" });
        if (patch.source !== "all") Object.assign(next, { speaker: "", speakerName: "", group: "" });
      }
      return router.replace({ path: route.path, query: queryFromFilters(next) });
    }

    // Only the feed's own routes carry filters; leaving for a thread does not.
    watch(() => route.query, (query) => {
      if (route.path === "/" || route.path === COMPOSE_PATH) show(query);
    });

    // New thoughts wait above the list until asked for, so it does not move while read.
    useFeedListener();
    const newLabel = computed(() => {
      // Thoughts a reply has moved up are activity, not new thoughts.
      if (feed.waiting.some((entry) => entry.id in feed.byId)) return t("newActivity");
      const count = feed.waiting.length;
      return feed.waitingMore ? t("newThoughtsMore", { count }) : t("newThoughts", { count }, count);
    });
    async function showNew() {
      await feed.showNew();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    onMounted(() => {
      repliesSeen.start();
      feed.loadPeers();
      show(route.query);
    });

    // Every thought these filters match, not just the pages shown.
    const exportFeed = () => feed.collect();
    const exportName = computed(() => {
      const f = feed.filters;
      const source = f.source?.peer ? peerName({ remote: true, peer_id: f.source.peer }) || f.source.peer : ["mine", "node"].includes(f.source) ? f.source : "";
      return csvName("fourthoughts", source, f.speakerName || f.speaker, f.type, f.domain, f.tier, f.q);
    });

    // Back to the thought that was at the top, by id, when returning to a list.
    const bar = ref(null);
    const { restoring } = useFeedScroll({ bar, route, feedPaths: ["/", COMPOSE_PATH] });

    // What is new since the account's last visit, and the way back to where it was.
    const { offered, resuming, resume } = useFeedVisit({ bar, restoring });
    const continueLabel = computed(() => t("continueFeed", { count: `${feed.news.count}${feed.news.more ? "+" : ""}` }));

    // The bar casts a shadow once cards scroll beneath it.
    const stuck = ref(false);
    const onScroll = () => {
      stuck.value = window.scrollY > 0;
    };
    onMounted(() => {
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
    });
    onBeforeUnmount(() => window.removeEventListener("scroll", onScroll));

    // The next page loads as Load more comes near the view; the button stays
    // for when it cannot (no IntersectionObserver, or a failed page).
    const more = ref(null);
    let observer = null;
    watch(more, (el) => {
      observer?.disconnect();
      observer = null;
      if (!el || typeof IntersectionObserver === "undefined") return;
      observer = new IntersectionObserver(
        (seen) => {
          if (seen.some((item) => item.isIntersecting) && !feed.error) feed.loadMore();
        },
        { rootMargin: "400px 0px" }
      );
      observer.observe(el);
    });
    onBeforeUnmount(() => observer?.disconnect());

    return {
      enter,
      feedReferences,
      openReference,
      repliesSeen,
      newLabel,
      showNew,
      offered,
      resuming,
      resume,
      continueLabel,
      SKELETON_WIDTHS,
      t,
      icons: ICONS,
      feed,
      exportFeed,
      exportName,
      bar,
      more,
      stuck,
      filtered,
      showEmpty,
      offlineMessage,
      missingMessage,
      peerName,
      composer,
      isReplying,
      isVoting,
      open,
      changeFilters,
      vote,
      reply,
      staked,
      closeReply,
      compose,
      done,
      dismissed,
      composeOpen,
      inlineOpen,
      setOpen,
    };
  },
});
</script>

<style scoped>
/*
 * The search and filters stay at the top of the feed, just under the
 * header, over the page's own background so cards pass beneath them.
 */
.feed-page__filters {
  position: sticky;
  top: var(--jot-header-height, 50px);
  z-index: 2;
  margin: -16px -16px 0;
  padding: 16px 16px 8px;
  background: var(--jot-page-background);
  transition: box-shadow 0.2s;
}
.feed-page__export {
  height: 40px;
}
.feed-page__filters--stuck {
  background: var(--jot-surface);
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.2);
}
.body--dark .feed-page__filters--stuck {
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.6);
}
.feed-page__read-line {
  height: 2px;
  border-radius: 1px;
  background: var(--q-primary);
}
.feed-page__new {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 8px);
  pointer-events: none;
}
.feed-page__new > * {
  pointer-events: auto;
}
.feed-page__new-enter-active,
.feed-page__new-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}
.feed-page__new-enter-from,
.feed-page__new-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
.feed-page {
  max-width: var(--jot-column);
  margin: 0 auto;
  padding-bottom: 88px;
}
</style>

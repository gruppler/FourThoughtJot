<template>
  <q-page class="thread-page q-pa-md jot-stack">
    <div data-test="thread-bar" class="thread-page__bar row items-center" :class="{ 'thread-page__bar--stuck': stuck }">
      <q-btn data-test="back" flat dense no-caps :icon="icons.arrow_left" :label="t('Back')" @click="back" />
      <q-space />
      <q-btn-group v-if="hasNodes" data-test="thread-actions" outline class="thread-page__actions">
        <export-button
          v-if="hasNodes"
          outline
          color="grey-7"
          :collect="exportThread"
          :name="exportName"
          :label="t('Download this thread as CSV')"
        />
      </q-btn-group>
    </div>


    <q-banner v-if="feedbackAsk" data-test="feedback-banner" rounded dense class="bg-primary text-on-primary" role="status">
      {{ t("feedbackRequested", { what: t(feedbackAsk) }) }}
    </q-banner>

    <div v-if="notFound" data-test="not-found" class="text-center text-grey q-pa-lg">
      {{ t("Thought not found") }}
    </div>

    <q-banner v-else-if="thread.error" data-test="error" rounded class="bg-negative text-white" role="alert">
      <div class="text-weight-medium">{{ t("Could not load the thread") }}</div>
      <div class="jot-selectable">{{ thread.error.message }}</div>
      <template #action>
        <q-btn data-test="retry" flat color="white" :label="t('Retry')" @click="load()" />
      </template>
    </q-banner>

    <template v-if="thread.loading && !hasNodes">
      <thought-card-skeleton v-for="(width, n) in SKELETON_WIDTHS" :key="n" :width="width" />
    </template>

    <thread-tree
      v-if="hasNodes"
      :items="thread.tree"
      :focus-id="thread.focusId"
      :peer-name="peerName"
      :reply-disabled="composer.staking"
      :references-of="referencesOf"
      :active-of="activeOf"
      :enter="arrivals.enter"
      @reply="reply"
      @vote="vote"
      @open-reference="openReference"
    >
      <template #below="{ entry }">
        <inline-actions
          :entry="entry"
          :voting="isVoting(entry)"
          :replying="isReplying(entry)"
          @staked="staked"
          @queued="queued"
        />
        <q-card v-if="sendingUnder(entry)" data-test="sending-reply" flat bordered class="q-pa-sm q-mt-sm q-ml-md">
          <div class="text-body2 thread-page__text jot-selectable">{{ sending.thought }}</div>
          <q-badge color="grey" :label="t('Sending')" />
        </q-card>
        <q-card
          v-for="item in queuedUnder(entry)"
          :key="item.key"
          data-test="queued-reply"
          flat
          bordered
          class="q-pa-sm q-mt-sm q-ml-md"
        >
          <div class="text-body2 thread-page__text jot-selectable">{{ item.thought }}</div>
          <q-badge color="info" :label="t('Queued')" />
          <span class="text-caption q-ml-sm">{{ t("Saved to the outbox. It will be sent when you are back online.") }}</span>
        </q-card>
      </template>
    </thread-tree>

    <!-- Thoughts elsewhere on this node that refer to the one in focus. -->
    <section v-if="hasNodes && citedElsewhere.length" data-test="cited-by" class="thread-page__cited-by column no-wrap">
      <div class="text-caption text-grey-7">{{ t("Referred to by") }}</div>
      <thought-reference
        v-for="entry in citedElsewhere"
        :id="entry.id"
        :key="String(entry.id)"
        :peer-id="entry.peer_id ?? null"
        :entry="entry"
        @open="openCited(entry)"
      />
    </section>

    <!-- The thought came from the feed; its replies hold their places until the thread arrives. -->
    <div v-if="pendingReplies" data-test="replies-pending" class="thread-page__pending column no-wrap" aria-busy="true">
      <thought-card-skeleton v-for="n in pendingReplies" :key="n" :width="SKELETON_WIDTHS[(n - 1) % SKELETON_WIDTHS.length]" />
    </div>

    <!-- As the feed's Compose, out of the way while a reply or vote is open. -->
    <q-page-sticky v-if="canDiscuss && hasNodes" position="bottom-right" :offset="[18, 18]">
      <q-btn
        v-show="!inlineOpen"
        data-test="discuss"
        fab
        color="primary"
        text-color="on-primary"
        :icon="icons.chat"
        :aria-label="t('referToThread', { name: irisName })"
        @click="discuss"
      >
        <q-tooltip anchor="center left" self="center right">{{ t("referToThread", { name: irisName }) }}: {{ t("Adds it to the thoughts your next message refers to") }}</q-tooltip>
      </q-btn>
    </q-page-sticky>
  </q-page>
</template>

<script>
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import { cameBack, saveThreadPlace } from "src/composables/thread-scroll.js";
import { useThreadStore } from "stores/thread";
import { useFeedListener } from "src/composables/feed-listener.js";
import { useComposerStore } from "stores/composer";
import { useFeedStore } from "stores/feed";
import { useRepliesSeenStore } from "stores/replies-seen";
import ThreadTree from "components/ThreadTree.vue";
import ThoughtCardSkeleton from "components/ThoughtCardSkeleton.vue";
import ThoughtReference from "components/ThoughtReference.vue";
import { useCitedBy } from "src/composables/cited-by.js";
import InlineActions, { revealBy } from "components/InlineActions.vue";
import ExportButton from "components/ExportButton.vue";
import { csvName } from "src/utils/export-csv.js";
import { useInlineActions } from "src/composables/inline-actions.js";
import ICONS from "src/icons.js";
import { useArrivals } from "src/composables/arrivals.js";
import { useChatStore } from "stores/chat";
import { useSessionStore } from "stores/session";
import { useRhizome } from "src/services/rhizome/index.js";
import { requestedLabel } from "src/utils/notification.js";
import { citedIds } from "src/utils/cited.js";

const STAKE_PREFIX = "fourthought:stake:";

const same = (a, b) => a !== null && String(a) === String(b);

/**
 * A thought's thread at `/t/:id`, from the peer `?peer=` when set; `?vote=1`
 * opens voting on the focus thought. Reply and Vote open under their node,
 * as in the feed (`useInlineActions`); pressing either again folds it. ThoughtComposer reports outcomes only, so a staked reply is added
 * when Rhizome returns it, and a queued one shows under its parent, marked
 * queued, while this thread stays open. References link to their own threads,
 * through the same peer for portable ids.
 */
export default defineComponent({
  name: "ThreadPage",
  components: { ThreadTree, ThoughtCardSkeleton, ThoughtReference, InlineActions, ExportButton },
  setup() {
    const SKELETON_WIDTHS = ["60%", "85%", "45%"];
    const { t } = useI18n();
    const irisName = useIrisName();
    const route = useRoute();
    const router = useRouter();
    const thread = useThreadStore();
    // A thought new to the thread while it sat open; another thread is another list.
    // What refers to the thought in focus, asked again as the thread grows.
    // A peer's thought is named by its portable stake id, as this node's thoughts refer to it.
    const portableId = (id) => {
      if (id === null) return null;
      if (String(id).startsWith(STAKE_PREFIX)) return id;
      return thread.entryOf(id)?.stake_id ?? null;
    };
    // Each peer is asked too, by the stake id.
    const peersOf = useFeedStore();
    if (!peersOf.peers.length) peersOf.loadPeers();
    const citedBy = useCitedBy(() => ({
      id: thread.peerId ? portableId(thread.focusId) : thread.focusId,
      stake: portableId(thread.focusId),
      peers: peersOf.peers.map((peer) => peer.node_id),
      version: Object.keys(thread.nodes).length,
    }));
    // Those shown in the thread already, such as a reply citing its parent, are left out.
    const citedElsewhere = computed(() => {
      const shown = new Set(Object.values(thread.nodes).flatMap((entry) => [String(entry.id), String(entry.stake_id ?? entry.id)]));
      return citedBy.entries.value.filter((entry) => !shown.has(String(entry.id)) && !shown.has(String(entry.stake_id ?? entry.id)));
    });
    // A peer's thought opens in that peer's thread.
    const openCited = (entry) =>
      entry.peer_id
        ? router.push({ path: `/t/${encodeURIComponent(entry.id)}`, query: { peer: entry.peer_id } })
        : openReference(entry.id);
    const arrivals = useArrivals(
      () => ({ key: `${thread.peerId ?? ""}:${thread.rootId}`, ids: Object.values(thread.nodes).map((entry) => entry.id), busy: thread.loading }),
      "data-node-id",
      // Coming back reads the thread kept on screen again; what that adds grows in.
      { throughLoads: true }
    );
    // Replies that arrive while the thread is open join it.
    useFeedListener(() => thread.refresh());
    const composer = useComposerStore();
    const feed = useFeedStore();
    // Reading a thread of this node sees its replies, up to leaving it.
    const repliesSeen = useRepliesSeenStore();
    const seeReplies = () => {
      if (thread.rootId != null && thread.peerId == null) repliesSeen.markSeen(thread.rootId);
    };
    watch(() => [thread.rootId, thread.peerId, thread.loading], seeReplies);
    onBeforeUnmount(seeReplies);
    const chat = useChatStore();
    const session = useSessionStore();
    // As in Rhizome: agents, and some model to run them on.
    const canDiscuss = computed(() => session.canChat);

    /**
     * Points the next chat message at this thread's thought and opens the
     * chat; `/integrate` there brings the thread in as Rhizome's "Discuss in
     * chat" does.
     */
    function discuss() {
      const entry = thread.focusId === null ? null : thread.entryOf(thread.focusId);
      if (!entry) return;
      chat.attach(thread.peerId && !entry.peer_id ? { ...entry, peer_id: thread.peerId } : entry);
      router.push("/chat");
    }

    // A request from Notifications (`?feedback=`) says what was asked, while it is still open.
    const feedbackAsk = ref(null);
    let feedbackRead = 0;
    async function loadFeedback(location = route) {
      const mine = ++feedbackRead;
      feedbackAsk.value = null;
      const id = location.query.feedback;
      if (!id) return;
      try {
        const item = await useRhizome().notification(String(id));
        if (mine !== feedbackRead) return;
        if (item.event === "request" && (item.status === "unread" || item.status === "read")) feedbackAsk.value = requestedLabel(item);
      } catch {
        // Not this speaker's, or gone: no banner.
      }
    }

    const { replyingId, votingId, isReplying, isVoting, reply, vote, openVote, closeReply, closeAll } = useInlineActions();
    const inlineOpen = computed(() => replyingId.value !== null || votingId.value !== null);
    const queuedReplies = ref([]);
    const sending = ref(null);
    let pending = null;
    let nextKey = 1;

    const hasNodes = computed(() => Object.keys(thread.nodes).length > 0);
    // While only the thought from the feed is shown: one placeholder per reply it has, up to three.
    const pendingReplies = computed(() => {
      const shown = Object.values(thread.nodes);
      if (!thread.loading || shown.length !== 1) return 0;
      return Math.min(shown[0].reply_count ?? 0, 3);
    });
    // The whole thread, oldest first, as loaded.
    const exportThread = () =>
      Object.values(thread.nodes).sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    const exportName = computed(() => csvName("thread", String(thread.rootId ?? thread.focusId ?? "").split(":").slice(-2).join("-")));
    const notFound = computed(() => thread.error?.kind === "notFound" && !hasNodes.value);
    // A peer's thread opened by a link names its node once the peers are known.
    watch(() => thread.peerId, (peer) => {
      if (peer && !feed.peers.length) feed.loadPeers();
    }, { immediate: true });
    const peerName = computed(() =>
      thread.peerId ? feed.peers.find((peer) => peer.node_id === thread.peerId)?.name ?? "" : ""
    );

    // Each cited thought once it is read: its entry, or that it is unavailable.
    // A reference not read yet holds its place as a skeleton, so the card does not grow when it comes.
    const referencesOf = (entry) =>
      citedIds(entry).map((id) => {
        const read = thread.references[String(id)];
        return read?.entry || read?.unavailable ? { id, ...read } : { id, loading: true };
      });
    const queuedUnder = (entry) => queuedReplies.value.filter((item) => same(item.parentId, entry.id));
    const sendingUnder = (entry) => sending.value !== null && same(sending.value.parentId, entry.id);

    // Whether the reader has moved about since the thread began loading: its
    // thoughts show before the rest of it is read. A scroll event would not
    // tell a reader's scroll from the router's.
    let moved = false;
    const MOVES = ["wheel", "touchmove", "keydown", "pointerdown"];
    const onMove = () => { moved = true; };
    onMounted(() => MOVES.forEach((type) => window.addEventListener(type, onMove, { passive: true })));
    onBeforeUnmount(() => MOVES.forEach((type) => window.removeEventListener(type, onMove)));

    // `within`: moving to another thought of the thread shown, which needs no new `/thread`.
    async function load(location = route, { within = false } = {}) {
      const id = location.params.id;
      closeAll();
      queuedReplies.value = [];
      moved = false;
      await thread.open(id, location.query.peer || null, { within });
      if (route.params.id !== id) return;
      if (location.query.vote === "1" && thread.focusId !== null) {
        openVote(thread.focusId);
      }
      // Opened (not come back to): the thought asked for shows, if it does not already and the reader stayed put.
      await nextTick();
      requestAnimationFrame(() => {
        if (route.params.id !== id || cameBack(location) || moved) return;
        revealFocus();
      });
    }
    function revealFocus() {
      if (thread.focusId === null) return;
      const el = document.querySelector(`[data-node-id="${CSS.escape(String(thread.focusId))}"]`);
      const by = revealBy(el);
      if (by) globalThis.scrollBy?.({ top: by, behavior: "smooth" });
    }

    // Loads on mount and when the page is reused for another id or peer, never for a route it leaves.
    onMounted(() => {
      load();
      loadFeedback();
    });
    // Its place, by thought, for coming back with Back.
    onBeforeRouteLeave((to, from) => saveThreadPlace(from));
    // And for a reload, such as into a new version.
    const onPageHide = () => saveThreadPlace(route);
    window.addEventListener("pagehide", onPageHide);
    onBeforeUnmount(() => window.removeEventListener("pagehide", onPageHide));
    onBeforeRouteUpdate((to, from) => {
      if (to.path !== from.path || to.query.peer !== from.query.peer) saveThreadPlace(from);
      if (to.params.id !== from.params.id || to.query.peer !== from.query.peer) load(to, { within: true });
      if (to.query.feedback !== from.query.feedback) loadFeedback(to);
    });

    function back() {
      if (router.options.history.state?.back) router.back();
      else router.push("/");
    }

    // A reply shows as sending while its stake runs. A queued stake resets the
    // draft, and with it the reply target, before `queued` fires, so its text
    // and parent are kept from when the stake started.
    watch(() => composer.staking, (staking) => {
      if (staking) pending = { parentId: replyingId.value, thought: composer.draft.thought.trim() };
      sending.value = staking ? pending : null;
    }, { flush: "sync" });

    function staked(entry) {
      thread.insert(entry);
      seeReplies();
      const parent = feed.byId[entry.reply_to];
      if (parent) feed.upsert({ ...parent, reply_count: (parent.reply_count ?? 0) + 1 });
      closeReply();
    }

    function queued() {
      queuedReplies.value.push({ key: nextKey++, ...pending });
      closeReply();
    }


    function openReference(id) {
      const remote = thread.peerId && String(id).startsWith(STAKE_PREFIX);
      router.push({ path: `/t/${encodeURIComponent(id)}`, query: remote ? { peer: thread.peerId } : {} });
    }

    // The bar stays under the header and casts a shadow once thoughts scroll beneath it.
    const stuck = ref(false);
    const onScroll = () => {
      stuck.value = window.scrollY > 0;
    };
    onMounted(() => {
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
    });
    onBeforeUnmount(() => window.removeEventListener("scroll", onScroll));

    const activeOf = (entry) => (isReplying(entry) ? "reply" : isVoting(entry) ? "vote" : null);

    return {
      citedElsewhere,
      openCited,
      arrivals,
      inlineOpen,
      irisName,
      SKELETON_WIDTHS,
      activeOf,
      stuck,
      t,
      icons: ICONS,
      thread,
      composer,
      chat,
      canDiscuss,
      discuss,
      feedbackAsk,
      isReplying,
      isVoting,
      hasNodes,
      pendingReplies,
      exportThread,
      exportName,
      notFound,
      peerName,
      referencesOf,
      queuedUnder,
      sending,
      sendingUnder,
      load,
      back,
      reply,
      staked,
      queued,
      vote,
      openReference,
    };
  },
});
</script>

<style scoped>
.thread-page__actions {
  height: 40px;
}
/* Indented one step as replies are, and as close as the tree's own cards. */
.thread-page__cited-by {
  gap: 6px;
}
.thread-page__pending {
  gap: 8px;
  margin: -8px 0 0 16px;
}
/* Like the feed's filters: under the header, over the page's background. */
.thread-page__bar {
  position: sticky;
  top: var(--jot-header-height, 50px);
  z-index: 2;
  margin: -16px -16px 0;
  padding: 16px 16px 8px;
  background: var(--jot-page-background);
  transition: box-shadow 0.2s;
}
.thread-page__bar--stuck {
  background: var(--jot-surface);
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.2);
}
.body--dark .thread-page__bar--stuck {
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.6);
}
.thread-page {
  max-width: var(--jot-column);
  margin: 0 auto;
  /* Room for the Iris button over the last thought. */
  padding-bottom: 88px;
}
.thread-page__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>

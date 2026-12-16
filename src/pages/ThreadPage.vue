<template>
  <q-page class="thread-page q-pa-md jot-stack">
    <div data-test="thread-bar" class="thread-page__bar row items-center" :class="{ 'thread-page__bar--stuck': stuck }">
      <q-btn data-test="back" flat dense no-caps :icon="icons.arrow_left" :label="t('Back')" @click="back" />
      <q-space />
      <q-btn-group v-if="canDiscuss || hasNodes" data-test="thread-actions" outline class="thread-page__actions">
        <q-btn
          v-if="canDiscuss"
          data-test="discuss"
          outline
          color="grey-7"
          :icon="icons.chat"
          :aria-label="t('discussWithIris', { name: irisName })"
          :loading="discussing"
          :disable="!hasNodes || chat.running"
          @click="discuss"
        >
          <q-tooltip>{{ t("discussWithIris", { name: irisName }) }}: {{ t("Bring this thread into your current conversation") }}</q-tooltip>
        </q-btn>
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

    <q-banner v-if="discussError" data-test="discuss-error" rounded dense class="bg-negative text-white jot-selectable" role="alert">
      {{ discussError }}
    </q-banner>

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
  </q-page>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import { saveThreadPlace } from "src/composables/thread-scroll.js";
import { useThreadStore } from "stores/thread";
import { useComposerStore } from "stores/composer";
import { useFeedStore } from "stores/feed";
import ThreadTree from "components/ThreadTree.vue";
import ThoughtCardSkeleton from "components/ThoughtCardSkeleton.vue";
import InlineActions from "components/InlineActions.vue";
import ExportButton from "components/ExportButton.vue";
import { csvName } from "src/utils/export-csv.js";
import { useInlineActions } from "src/composables/inline-actions.js";
import ICONS from "src/icons.js";
import { useChatStore } from "stores/chat";
import { useSessionStore } from "stores/session";
import { useRhizome } from "src/services/rhizome/index.js";
import { requestedLabel } from "src/utils/notification.js";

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
  components: { ThreadTree, ThoughtCardSkeleton, InlineActions, ExportButton },
  setup() {
    const SKELETON_WIDTHS = ["60%", "85%", "45%"];
    const { t } = useI18n();
    const irisName = useIrisName();
    const route = useRoute();
    const router = useRouter();
    const thread = useThreadStore();
    const composer = useComposerStore();
    const feed = useFeedStore();
    const chat = useChatStore();
    const session = useSessionStore();
    const discussing = ref(false);
    const discussError = ref("");
    // As in Rhizome: agents, and some model to run them on.
    const canDiscuss = computed(() => {
      const access = session.access ?? {};
      return access.use_agents === true && Boolean(access.use_local_models || access.use_paid_models || access.use_subscription_models);
    });

    /** Brings this thread into the chat, as Rhizome's "Discuss in chat" does, then opens the chat. */
    async function discuss() {
      if (discussing.value || thread.focusId === null) return;
      discussing.value = true;
      discussError.value = "";
      const started = await chat.discuss(thread.focusId, thread.peerId);
      discussing.value = false;
      if (started) router.push("/chat");
      else discussError.value = chat.error?.message || t("chatFailed", { name: irisName.value });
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

    const { replyingId, isReplying, isVoting, reply, vote, openVote, closeReply, closeAll } = useInlineActions();
    const queuedReplies = ref([]);
    const sending = ref(null);
    let pending = null;
    let nextKey = 1;

    const hasNodes = computed(() => Object.keys(thread.nodes).length > 0);
    // The whole thread, oldest first, as loaded.
    const exportThread = () =>
      Object.values(thread.nodes).sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    const exportName = computed(() => csvName("thread", String(thread.rootId ?? thread.focusId ?? "").split(":").slice(-2).join("-")));
    const notFound = computed(() => thread.error?.kind === "notFound" && !hasNodes.value);
    const peerName = computed(() =>
      thread.peerId ? feed.peers.find((peer) => peer.node_id === thread.peerId)?.name ?? "" : ""
    );

    // Each cited thought once it is read: its entry, or that it is unavailable.
    const referencesOf = (entry) =>
      (entry.references ?? []).map((id) => ({ id, ...thread.references[String(id)] })).filter((item) => item.entry || item.unavailable);
    const queuedUnder = (entry) => queuedReplies.value.filter((item) => same(item.parentId, entry.id));
    const sendingUnder = (entry) => sending.value !== null && same(sending.value.parentId, entry.id);

    // `within`: moving to another thought of the thread shown, which needs no new `/thread`.
    async function load(location = route, { within = false } = {}) {
      const id = location.params.id;
      closeAll();
      queuedReplies.value = [];
      await thread.open(id, location.query.peer || null, { within });
      if (location.query.vote === "1" && route.params.id === id && thread.focusId !== null) {
        openVote(thread.focusId);
      }
    }

    // Loads on mount and when the page is reused for another id or peer, never for a route it leaves.
    onMounted(() => {
      load();
      loadFeedback();
    });
    // Its place, by thought, for coming back with Back.
    onBeforeRouteLeave((to, from) => saveThreadPlace(from));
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
      discussing,
      discussError,
      discuss,
      feedbackAsk,
      isReplying,
      isVoting,
      hasNodes,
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
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.2);
}
.body--dark .thread-page__bar--stuck {
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.6);
}
.thread-page {
  max-width: 720px;
  margin: 0 auto;
}
.thread-page__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>

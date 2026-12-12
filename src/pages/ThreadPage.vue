<template>
  <q-page class="thread-page q-pa-md column q-gutter-md">
    <div class="row items-center">
      <q-btn data-test="back" flat dense no-caps :icon="icons.arrow_left" :label="t('Back')" @click="back" />
    </div>

    <div v-if="notFound" data-test="not-found" class="text-center text-grey q-pa-lg">
      {{ t("Thought not found") }}
    </div>

    <q-banner v-else-if="thread.error" data-test="error" rounded class="bg-negative text-white" role="alert">
      <div class="text-weight-medium">{{ t("Could not load the thread") }}</div>
      <div>{{ thread.error.message }}</div>
      <template #action>
        <q-btn data-test="retry" flat color="white" :label="t('Retry')" @click="load()" />
      </template>
    </q-banner>

    <template v-if="thread.loading && !hasNodes">
      <q-card v-for="n in 3" :key="n" data-test="skeleton" flat bordered class="q-pa-md">
        <q-skeleton type="text" width="40%" />
        <q-skeleton type="text" />
        <q-skeleton type="text" width="70%" />
      </q-card>
    </template>

    <thread-tree
      v-if="hasNodes"
      :items="thread.tree"
      :focus-id="thread.focusId"
      :peer-name="peerName"
      :reply-disabled="composer.staking"
      @reply="reply"
      @vote="toggleVote"
    >
      <template #below="{ entry }">
        <div v-if="refsOf(entry).length" data-test="references" class="column q-gutter-xs q-mt-xs q-ml-md">
          <template v-for="id in refsOf(entry)" :key="String(id)">
            <q-card
              v-if="thread.references[String(id)]?.entry"
              data-test="reference"
              flat
              bordered
              class="thread-page__reference cursor-pointer q-pa-sm text-caption"
              role="link"
              tabindex="0"
              @click="openReference(id)"
              @keydown.enter="openReference(id)"
            >
              {{ thread.references[String(id)].entry.thought }}
            </q-card>
            <q-card v-else-if="thread.references[String(id)]" data-test="reference-unavailable" flat bordered class="q-pa-sm text-caption text-grey">
              {{ t("Reference unavailable") }}
            </q-card>
          </template>
        </div>
        <vote-panel v-if="isOpen(votingId, entry)" :entry-id="entry.id" />
        <thought-composer
          v-if="isOpen(replyingId, entry)"
          data-test="reply-composer"
          class="q-mt-sm"
          compact
          @staked="staked"
          @queued="queued"
        />
        <q-card v-if="sendingUnder(entry)" data-test="sending-reply" flat bordered class="q-pa-sm q-mt-sm q-ml-md">
          <div class="text-body2 thread-page__text">{{ sending.thought }}</div>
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
          <div class="text-body2 thread-page__text">{{ item.thought }}</div>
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
import { onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import { useThreadStore } from "stores/thread";
import { useComposerStore } from "stores/composer";
import { useFeedStore } from "stores/feed";
import ThreadTree from "components/ThreadTree.vue";
import VotePanel from "components/VotePanel.vue";
import ThoughtComposer from "components/ThoughtComposer.vue";
import ICONS from "src/icons.js";

const STAKE_PREFIX = "fourthought:stake:";

const same = (a, b) => a !== null && String(a) === String(b);

/**
 * A thought's thread at `/t/:id`, from the peer `?peer=` when set; `?vote=1`
 * opens voting on the focus thought. Reply opens one compact composer under
 * its node. ThoughtComposer reports outcomes only, so a staked reply is added
 * when Rhizome returns it, and a queued one shows under its parent, marked
 * queued, while this thread stays open. References link to their own threads,
 * through the same peer for portable ids.
 */
export default defineComponent({
  name: "ThreadPage",
  components: { ThreadTree, VotePanel, ThoughtComposer },
  setup() {
    const { t } = useI18n();
    const route = useRoute();
    const router = useRouter();
    const thread = useThreadStore();
    const composer = useComposerStore();
    const feed = useFeedStore();

    const replyingId = ref(null);
    const votingId = ref(null);
    const queuedReplies = ref([]);
    const sending = ref(null);
    let pending = null;
    let nextKey = 1;

    const hasNodes = computed(() => Object.keys(thread.nodes).length > 0);
    const notFound = computed(() => thread.error?.kind === "notFound" && !hasNodes.value);
    const peerName = computed(() =>
      thread.peerId ? feed.peers.find((peer) => peer.node_id === thread.peerId)?.name ?? "" : ""
    );

    const isOpen = (id, entry) => same(id, entry.id);
    const refsOf = (entry) => entry.references ?? [];
    const queuedUnder = (entry) => queuedReplies.value.filter((item) => same(item.parentId, entry.id));
    const sendingUnder = (entry) => sending.value !== null && same(sending.value.parentId, entry.id);

    // A reply composer that closes without staking leaves no reply target behind.
    function abandonReply() {
      if (replyingId.value !== null && !composer.staking) composer.setReplyTarget(null);
      replyingId.value = null;
    }

    async function load(location = route) {
      const id = location.params.id;
      abandonReply();
      votingId.value = null;
      queuedReplies.value = [];
      await thread.open(id, location.query.peer || null);
      if (location.query.vote === "1" && route.params.id === id && thread.focusId !== null) {
        votingId.value = thread.focusId;
      }
    }

    // Loads on mount and when the page is reused for another id or peer, never for a route it leaves.
    onMounted(() => load());
    onBeforeRouteUpdate((to, from) => {
      if (to.params.id !== from.params.id || to.query.peer !== from.query.peer) load(to);
    });

    function back() {
      if (router.options.history.state?.back) router.back();
      else router.push("/");
    }

    function closeReply() {
      replyingId.value = null;
    }

    // One reply at a time: Reply waits until a running stake reports its outcome.
    function reply(entry) {
      if (composer.staking) return;
      composer.setReplyTarget(entry);
      replyingId.value = entry.id;
    }

    // A stake clears the reply target too; the composer stays mounted until it reports the outcome.
    watch(() => composer.replyTarget, (target) => {
      if (!target && !composer.staking) closeReply();
    }, { flush: "sync" });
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

    onBeforeUnmount(abandonReply);

    function toggleVote(entry) {
      votingId.value = same(votingId.value, entry.id) ? null : entry.id;
    }

    function openReference(id) {
      const remote = thread.peerId && String(id).startsWith(STAKE_PREFIX);
      router.push({ path: `/t/${encodeURIComponent(id)}`, query: remote ? { peer: thread.peerId } : {} });
    }

    return {
      t,
      icons: ICONS,
      thread,
      composer,
      replyingId,
      votingId,
      hasNodes,
      notFound,
      peerName,
      isOpen,
      refsOf,
      queuedUnder,
      sending,
      sendingUnder,
      load,
      back,
      reply,
      staked,
      queued,
      toggleVote,
      openReference,
    };
  },
});
</script>

<style scoped>
.thread-page {
  max-width: 720px;
  margin: 0 auto;
}
.thread-page__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.thread-page__reference:focus-visible {
  outline: 2px solid var(--jot-primary-ink);
  outline-offset: -2px;
}
</style>

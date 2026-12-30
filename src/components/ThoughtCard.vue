<template>
  <q-card ref="root" flat class="thought-card" :class="`thought-card--${colors.color}`">
    <div
      data-test="open"
      class="thought-card__body cursor-pointer"
      :role="isVote ? 'button' : 'link'"
      tabindex="0"
      :aria-expanded="isVote ? String(expanded) : undefined"
      @click="activate"
      @keydown.enter="activate"
      @keydown.space.prevent="activate"
    >
      <div class="thought-card__header row items-center no-wrap">
        <q-avatar
          v-if="entry.type"
          data-test="type"
          class="thought-card__badge"
          size="32px"
          font-size="18px"
          role="img"
          :color="colors.color"
          :text-color="colors.textColor"
          :icon="icons[entry.type] || icons.category"
          :aria-label="label(entry.type)"
        >
          <q-tooltip>{{ label(entry.type) }}</q-tooltip>
        </q-avatar>
        <router-link
          v-if="speakerLink"
          data-test="speaker"
          class="thought-card__speaker thought-card__speaker--link text-weight-medium ellipsis"
          :to="speakerLink"
          @click.stop
          @keydown.enter.stop
          @keydown.space.stop
        >{{ speaker }}<q-tooltip>{{ speakerTip }}</q-tooltip></router-link>
        <span v-else data-test="speaker" class="thought-card__speaker text-weight-medium ellipsis">{{ speaker }}</span>
        <span v-if="entry.domain" data-test="domain" class="thought-card__muted no-wrap" :aria-label="domainTip">
          · {{ label(entry.domain) }}
          <q-tooltip>{{ domainTip }}</q-tooltip>
        </span>
        <q-space />
        <span data-test="time" class="thought-card__muted no-wrap">
          {{ time }}
          <q-tooltip>{{ fullTime }}</q-tooltip>
        </span>
        <q-icon
          v-if="entry.tier"
          data-test="tier"
          class="thought-card__muted"
          size="18px"
          role="img"
          :name="icons[entry.tier] || icons.category"
          :aria-label="tierTip"
        >
          <q-tooltip>{{ tierTip }}</q-tooltip>
        </q-icon>
      </div>
      <!-- What it answers, where a thread shows that further up. -->
      <slot name="answers" />
      <div v-if="parent" :data-test="isVote ? 'voted-on' : 'replying-to'" class="thought-card__parent column no-wrap">
        <div class="text-caption thought-card__muted">{{ isVote ? t("Voted on") : t("Replying to") }}</div>
        <div
          data-test="parent-open"
          class="thought-card__parent-link"
          role="link"
          tabindex="0"
          :aria-label="isVote ? t('Open the thought voted on') : t('Open the thought replied to')"
          @click.stop="$emit('open-reference', parent.id)"
          @keydown.enter.stop="$emit('open-reference', parent.id)"
          @keydown.space.stop.prevent="$emit('open-reference', parent.id)"
        >
          <thought-reference
            :id="parent.id"
            :entry="parent.loading ? undefined : parent.entry ?? null"
            :reason="parent.reason || ''"
            :loading="Boolean(parent.loading)"
            :brief="isVote"
            passive
          />
        </div>
      </div>
      <div v-if="entry.remote" data-test="remote" class="thought-card__node thought-card__muted row no-wrap items-center" :aria-label="remoteLabel">
        <q-icon :name="icons.remote" size="14px" class="q-mr-xs" />
        <span class="ellipsis">{{ t("onNode", { node: nodeName }) }}</span>
        <q-tooltip>{{ remoteLabel }}</q-tooltip>
      </div>
      <div v-if="showText" data-test="thought" class="thought-card__text jot-selectable">
        <template v-for="(part, i) in textParts" :key="i">
          <router-link
            v-if="part.mention && mentionLink(part.mention)"
            data-test="mention"
            class="thought-card__mention thought-card__mention--link"
            :to="mentionLink(part.mention)"
            @click.stop
            @keydown.enter.stop
            @keydown.space.stop
            >{{ mentionLabel(part.mention) }}<q-tooltip>{{ t('speakerFilterTip', { name: speakerName(part.mention.name) }) }}</q-tooltip></router-link
          ><span
            v-else-if="part.mention"
            data-test="mention"
            class="thought-card__mention"
            :class="{ 'thought-card__mention--unknown': !part.mention.name && part.mention.kind === 'user' }"
            >{{ mentionLabel(part.mention) }}<q-tooltip v-if="!part.mention.name || part.mention.kind === 'speaker'">{{ mentionTip(part.mention) }}</q-tooltip></span
          ><template v-else>{{ part.text }}</template>
        </template>
      </div>
      <div v-if="references.length" data-test="references" class="thought-card__references column">
        <thought-reference
          v-for="item in references"
          :id="item.id"
          :key="String(item.id)"
          :entry="item.loading ? undefined : item.entry ?? null"
          :reason="item.reason || ''"
          :loading="Boolean(item.loading)"
          @open="$emit('open-reference', item.id)"
        />
      </div>
      <button
        v-if="lastReply"
        type="button"
        data-test="last-reply"
        class="thought-card__last-reply row items-center no-wrap"
        :class="newReplies ? ['thought-card__last-reply--new', 'text-weight-medium', `text-${colors.ink}`] : 'thought-card__muted'"
        @click.stop="$emit('open', entry)"
        @keydown.enter.stop
        @keydown.space.stop
      >
        <q-icon :name="icons.reply" size="16px" class="q-mr-xs" />
        {{ newReplies ? t("newReplies", { time: lastReply }) : t("latestReply", { time: lastReply }) }}
        <q-tooltip>{{ formatTimestamp(entry.last_reply_at) }}</q-tooltip>
      </button>
    </div>

    <div class="thought-card__footer row items-center no-wrap">
      <div
        class="thought-card__meters row items-center no-wrap"
        :class="{ 'cursor-pointer': isVote }"
        @click="toggleDetails"
      >
        <score-meter
          v-for="score in scores"
          :key="score.name"
          :data-test="score.name"
          :icon="score.icon"
          :tip="score.tip"
          :fill="score.fill"
          :mark="score.mark"
          :origin="score.origin"
          :striped="score.striped"
          :color="colors.color"
        />
      </div>
      <q-btn-group flat class="thought-card__actions">
        <q-btn
          v-if="!isVote"
          data-test="reply"
          flat
          dense
          class="thought-card__action"
          :color="active === 'reply' ? colors.ink : undefined"
          :aria-expanded="String(active === 'reply')"
          size="14px"
          :icon="icons.reply"
          :aria-label="replyTip"
          :disable="replyDisabled"
          @click.stop="$emit('reply', entry)"
        >
          <q-badge
            v-if="replies"
            data-test="replies"
            class="thought-card__badge-count"
            :color="colors.color"
            :text-color="colors.textColor"
            floating
            rounded
          >
            {{ replies }}
          </q-badge>
          <q-tooltip>{{ replyTip }}</q-tooltip>
        </q-btn>
        <q-btn
          v-if="!isVote"
          data-test="vote"
          flat
          dense
          class="thought-card__action"
          :color="active === 'vote' ? colors.ink : undefined"
          :aria-expanded="String(active === 'vote')"
          size="14px"
          :icon="icons.vote"
          :aria-label="voteTip"
          @click.stop="$emit('vote', entry)"
        >
          <q-badge
            v-if="voteCount"
            data-test="votes"
            class="thought-card__badge-count"
            :color="colors.color"
            :text-color="colors.textColor"
            floating
            rounded
          >
            {{ voteCount }}
          </q-badge>
          <q-tooltip>{{ voteTip }}</q-tooltip>
        </q-btn>
        <q-btn
          v-if="subject"
          data-test="more"
          flat
          dense
          class="thought-card__action"
          size="12px"
          :icon="icons.more"
          :aria-label="t('More actions')"
          @click.stop
        >
          <q-tooltip>{{ t("More actions") }}</q-tooltip>
          <q-menu anchor="bottom right" self="top right">
            <q-list style="min-width: 200px">
              <q-item v-close-popup data-test="reference" clickable @click="reference">
                <q-item-section avatar><q-icon :name="icons.reference" /></q-item-section>
                <q-item-section>{{ t("Reference") }}</q-item-section>
              </q-item>
              <q-item v-if="canAskIris" v-close-popup data-test="ask-iris" clickable @click="askIris">
                <q-item-section avatar><q-icon :name="icons.chat" /></q-item-section>
                <q-item-section>{{ t("askIrisAbout", { name: irisName }) }}</q-item-section>
              </q-item>
              <q-item v-if="canShare" v-close-popup data-test="share-open" clickable @click="setShareOpen(true)">
                <q-item-section avatar><q-icon :name="icons.share" /></q-item-section>
                <q-item-section>{{ t("Share") }}</q-item-section>
              </q-item>
              <q-item
                v-if="canRequestFeedback"
                v-close-popup
                data-test="request-feedback-open"
                clickable
                @click="setFeedbackOpen(true)"
              >
                <q-item-section avatar><q-icon :name="icons.requestFeedback" /></q-item-section>
                <q-item-section>{{ t("Request feedback") }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
      </q-btn-group>
    </div>
    <share-dialog
      v-if="shareOpen && subject"
      :model-value="shareOpen"
      :entry="subject"
      @update:model-value="setShareOpen"
    />
    <request-feedback-dialog
      v-if="feedbackOpen && subject"
      :model-value="feedbackOpen"
      :entry="subject"
      @update:model-value="setFeedbackOpen"
    />
  <q-slide-transition>
      <div
        v-if="isVote && voted && expanded"
        data-test="vote-comparison"
        class="thought-card__comparison cursor-pointer"
        @click="toggleDetails"
      >
        <vote-breakdown
          :entry="voted"
          :summary="votedSummary"
          :values="{ verity: entry.verity, valence: entry.valence }"
          :values-label="t('speakerVote', { name: speaker })"
        />
      </div>
    </q-slide-transition>
  </q-card>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { useChatStore } from "stores/chat";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { formatTimestamp, relativeTime } from "src/utils/relative-time.js";
import { speakerName } from "src/utils/speaker-name.js";
import { useNow } from "src/composables/now.js";
import { speakerFeedRoute, speakerRoute } from "src/utils/feed-query.js";
import { ownNodeId } from "src/utils/node-id.js";
import { averageVote } from "src/utils/average-vote.js";
import { useComposerStore } from "src/stores/composer.js";
import { useSessionStore } from "src/stores/session.js";
import { useRoute, useRouter } from "vue-router";
import { COMPOSE_HASH } from "src/composables/compose-dialog.js";
import { useRouteDialog } from "src/composables/route-dialog.js";
import RequestFeedbackDialog from "components/RequestFeedbackDialog.vue";
import ShareDialog from "components/ShareDialog.vue";
import ThoughtReference from "components/ThoughtReference.vue";
import { mentionLabel, mentionParts } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import { typeColor } from "src/utils/type-color.js";
import ScoreMeter from "components/ScoreMeter.vue";
import VoteBreakdown from "components/VoteBreakdown.vue";
import { useVoteSummariesStore } from "stores/vote-summaries";
import ICONS from "src/icons.js";

const KNOWN = new Set([...ALLOWED_TYPES, ...ALLOWED_DOMAINS, ...ALLOWED_TIERS]);
const MAX_ID = 12;

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);
const isScore = (value) => typeof value === "number" && Number.isFinite(value);
const percent = (fraction) => `${Math.round(fraction * 1000) / 10}%`;

/**
 * One thought in a list, edged and badged in its type's colour. The body
 * opens the thread (click, Enter or Space); Reply and Vote emit their own
 * events without opening it. Every icon in the footer names itself in a
 * tooltip and an `aria-label`. Questions carry no verity, so theirs shows as
 * a dash over an empty meter. A remote entry is labelled with `peerName`, or
 * its `peer_id` without one. `replyDisabled` disables Reply. Once the card
 * is on screen it loads its vote summary: a voted thought shows its vote
 * count, and a tick on each meter where the votes' average sits. A vote
 * shown with the thought it votes on (`parent`) compares itself with that
 * thought's original scores and average in place of the meters.
 */
export default defineComponent({
  name: "ThoughtCard",
  components: { ScoreMeter, RequestFeedbackDialog, ShareDialog, ThoughtReference, VoteBreakdown },
  props: {
    entry: { type: Object, required: true },
    // The thoughts it cites, `{ id, entry }` or `{ id, unavailable }`, shown above its text.
    references: { type: Array, default: () => [] },
    // The thought it answers, shown above it where a reply stands alone (a person's feed).
    parent: { type: Object, default: null },
    /** Whether the thread has replies since the reader last saw them. */
    newReplies: { type: Boolean, default: false },
    peerName: { type: String, default: "" },
    replyDisabled: { type: Boolean, default: false },
    // Which of this thought's forms is open below it: 'reply', 'vote' or null.
    active: { type: String, default: null },
  },
  emits: ["open", "reply", "vote", "open-reference"],
  setup(props, { emit }) {
    const { t, locale } = useI18n();
    const voteSummaries = useVoteSummariesStore();
    const composer = useComposerStore();
    const session = useSessionStore();
    const route = useRoute();
    const router = useRouter();
    // A vote repeats the words of the thought it votes on, so where that
    // thought is shown above it, its own copy is left out; reply and vote
    // belong to the thought voted on, not to the vote.
    const isVote = computed(() => props.entry.assessment_of != null);
    const showText = computed(() => {
      const above = props.parent;
      return !isVote.value || !above || Boolean(above.unavailable) || (!above.entry && !above.loading);
    });
    // The thought this vote is on, once read, and its votes so far (my own left out).
    const voted = computed(() => (isVote.value ? props.parent?.entry ?? null : null));
    const votedSummary = computed(() => {
      const summary = voted.value ? voteSummaries.get(voted.value) : null;
      return summary ? { original: summary.original, aggregate: summary.aggregate, iris: summary.iris } : null;
    });
    // What the menu acts on: the thought itself, or for a vote the thought voted on (null until read).
    const subject = computed(() => (isVote.value ? voted.value : props.entry));
    // One dialog per thought, so Back closes the one this card opened.
    const dialogKey = computed(() => {
      const on = subject.value ?? props.entry;
      return `${on.peer_id ? `${on.peer_id}-` : ""}${on.stake_id || on.id}`;
    });
    const { open: feedbackOpen, setOpen: setFeedbackOpen } = useRouteDialog(
      () => `feedback-${dialogKey.value}`
    );
    const { open: shareOpen, setOpen: setShareOpen } = useRouteDialog(
      () => `share-${dialogKey.value}`
    );
    // Rhizome shares only non-private thoughts, and only a staker may ask.
    const canShare = computed(() => subject.value?.tier !== "private");
    const canAskIris = computed(() => session.canChat);
    const irisName = useIrisName();

    /** Points the next chat message at this thought and opens the chat. */
    function askIris() {
      useChatStore().attach(subject.value);
      router.push("/chat");
    }
    const canRequestFeedback = computed(() => subject.value?.tier !== "private" && session.canStake);

    /** Cites this thought in the compose draft and opens it, keeping the feed's filters. */
    function reference() {
      const entry = subject.value;
      composer.addReference(
        entry.remote
          ? { id: entry.stake_id || entry.id, peer_id: entry.peer_id, preview: entry.thought, type: entry.type }
          : { id: entry.id, preview: entry.thought, type: entry.type }
      );
      router.push({ path: "/", query: route.path === "/" ? route.query : {}, hash: COMPOSE_HASH });
    }
    const root = ref(null);

    // Discord mentions in the text, named from the thoughts loaded, and the speakers it names.
    const nameOf = useMentionNames();
    const textParts = computed(() => mentionParts(props.entry.thought, nameOf, props.entry.mentions));
    const mentionTip = ({ kind, id, name }) =>
      kind === "speaker" ? t("mentionPeer", { name: speakerName(name) }) : t(kind === "channel" ? "mentionChannel" : kind === "role" ? "mentionRole" : "mentionUser", { id });
    // A named speaker opens the feed of their thoughts: this node's, or their peer's.
    const ownNode = ref(null);
    onMounted(() => {
      if (props.entry.mentions?.length) ownNodeId(session.nodeUrl).then((id) => (ownNode.value = id), () => {});
    });
    const mentionLink = (mention) =>
      mention.kind === "speaker" && ownNode.value
        ? speakerFeedRoute(mention.speaker_id, speakerName(mention.name), mention.node_id === ownNode.value ? "" : mention.node_id)
        : null;

    const colors = computed(() => typeColor(props.entry.type));
    // A local speaker's name opens the feed filtered to their thoughts.
    const speakerLink = computed(() => speakerRoute(props.entry, speaker.value));
    const speakerTip = computed(() => t("speakerFilterTip", { name: speaker.value }));
    const speaker = computed(() => {
      const { username, local_username: local, speaker_id: id = "" } = props.entry;
      if (username || local) return speakerName(username || local);
      return id.length > MAX_ID ? `${id.slice(0, MAX_ID - 2)}…` : id;
    });
    const now = useNow();
    const time = computed(() => relativeTime(props.entry.timestamp, locale.value, now.value));
    // The thread's latest reply, as an activity-ordered feed gives it.
    const lastReply = computed(() => (props.entry.last_reply_at ? relativeTime(props.entry.last_reply_at, locale.value, now.value) : ""));
    // The exact time, in the browser's own date and time format.
    const fullTime = computed(() => formatTimestamp(props.entry.timestamp));
    const label = (value) => (KNOWN.has(value) ? t(capitalize(value)) : value);

    // Rhizome's average of the speakers' latest votes, without the original.
    const aggregate = computed(() =>
      averageVote({ aggregate: voteSummaries.get(props.entry)?.aggregate, question: props.entry.type === "question" })
    );
    const voteCount = computed(() => aggregate.value?.votes ?? 0);
    const signed = (value) => `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
    const votesTip = computed(() => {
      const value = aggregate.value;
      if (!value) return t("voteCount", 0);
      const parts = [t("voteCount", value.votes)];
      if (props.entry.type !== "question" && isScore(value.verity)) {
        parts.push(t("verityTip", { value: `${Math.round(value.verity * 100)}%` }));
      }
      if (isScore(value.valence)) parts.push(t("valenceTip", { value: signed(value.valence) }));
      return `${parts[0]} · ${t("Average")}: ${parts.slice(1).join(", ")}`;
    });

    // A vote's meters mark the thought it votes on: its original (a diamond) and its average.
    const votedAverage = computed(() =>
      averageVote({ aggregate: votedSummary.value?.aggregate, question: voted.value?.type === "question" })
    );
    const votedOriginal = computed(() =>
      voted.value ? votedSummary.value?.original ?? { verity: voted.value.verity, valence: voted.value.valence } : null
    );
    const expanded = ref(false);
    const toggleDetails = () => {
      if (isVote.value) expanded.value = !expanded.value;
    };
    // A vote's card opens and closes its comparison; any other opens its thread.
    const activate = () => (isVote.value ? toggleDetails() : emit("open", props.entry));

    const scores = computed(() => {
      const { type, verity, valence } = props.entry;
      const hasVerity = type !== "question" && isScore(verity);
      const hasValence = isScore(valence);
      const average = isVote.value ? votedAverage.value : aggregate.value;
      const original = isVote.value ? votedOriginal.value : null;
      const originalNote = (value) => (value ? ` · ${t("Original")} ${value}` : "");
      const origVerity = hasVerity && isScore(original?.verity) ? original.verity : null;
      const origValence = isScore(original?.valence) ? original.valence : null;
      const averageNote = (value) => (value ? ` · ${t("Average")} ${value}` : "");
      const avgVerity = hasVerity && isScore(average?.verity) ? average.verity : null;
      const avgValence = isScore(average?.valence) ? average.valence : null;
      return [
        {
          name: "verity",
          icon: ICONS.verity,
          tip:
            type === "question"
              ? t("Questions have no verity")
              : t("verityTip", { value: hasVerity ? `${Math.round(verity * 100)}%` : "—" }) +
                originalNote(origVerity === null ? "" : `${Math.round(origVerity * 100)}%`) +
                averageNote(avgVerity === null ? "" : `${Math.round(avgVerity * 100)}%`),
          fill: percent(hasVerity ? verity : 0),
          mark: avgVerity === null ? "" : percent(avgVerity),
          origin: origVerity === null ? "" : percent(origVerity),
          // A question has no verity: its track is striped, not empty.
          striped: type === "question",
        },
        {
          name: "valence",
          icon: ICONS.valence,
          tip:
            t("valenceTip", { value: hasValence ? signed(valence) : "—" }) +
            originalNote(origValence === null ? "" : signed(origValence)) +
            averageNote(avgValence === null ? "" : signed(avgValence)),
          fill: percent(hasValence ? (valence + 1) / 2 : 0),
          mark: avgValence === null ? "" : percent((avgValence + 1) / 2),
          origin: origValence === null ? "" : percent((origValence + 1) / 2),
        },
      ];
    });
    const domainTip = computed(() => t("domainTip", { domain: label(props.entry.domain) }));
    const tierTip = computed(() => t("tierTip", { tier: label(props.entry.tier) }));
    const replies = computed(() => props.entry.reply_count ?? 0);
    const repliesTip = computed(() => t("replyCount", replies.value));
    // Each button names its action and its count in one tooltip.
    const replyTip = computed(() => `${t("Reply")} · ${repliesTip.value}`);
    const voteTip = computed(() => `${t("Vote")} · ${votesTip.value}`);
    // The node a peer's thought is on: its name, or a short form of its id until that is known.
    const nodeName = computed(() => props.peerName || String(props.entry.peer_id ?? "").replace(/^rhizome:/, "").slice(0, 8));
    const remoteLabel = computed(() => t("remoteFrom", { peer: props.peerName || props.entry.peer_id }));

    // Loads the summary once the card is near the screen (at once without
    // IntersectionObserver).
    let observer = null;
    // A vote's marks need the summary of the thought it votes on, asked once that thought is read.
    watchEffect(() => {
      if (voted.value) voteSummaries.request(voted.value);
    });
    onMounted(() => {
      const el = root.value?.$el;
      if (typeof IntersectionObserver !== "function" || !el) {
        voteSummaries.request(props.entry);
        return;
      }
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((item) => item.isIntersecting)) return;
          voteSummaries.request(props.entry);
          observer.disconnect();
          observer = null;
        },
        { rootMargin: "200px" },
      );
      observer.observe(el);
    });
    onBeforeUnmount(() => observer?.disconnect());

    return {
      isVote,
      showText,
      voted,
      votedSummary,
      subject,
      expanded,
      toggleDetails,
      activate,
      canAskIris,
      askIris,
      irisName,
      t,
      icons: ICONS,
      colors,
      speaker,
      speakerLink,
      feedbackOpen,
      shareOpen,
      setShareOpen,
      canShare,
      setFeedbackOpen,
      canRequestFeedback,
      reference,
      speakerTip,
      time,
      fullTime,
      label,
      scores,
      domainTip,
      tierTip,
      replies,
      repliesTip,
      lastReply,
      remoteLabel,
      nodeName,
      root,
      voteCount,
      textParts,
      locale,
      typeColor,
      speakerName,
      formatTimestamp,
      mentionLabel,
      mentionTip,
      mentionLink,
      votesTip,
      replyTip,
      voteTip,
    };
  },
});
</script>

<style lang="scss" scoped>
// Each type's colour, as `--card-type` on its card: the left edge, and the
// frame a thread puts around its focused card.
$card-types: (
  "statement": $statement,
  "reflection": $reflection,
  "prediction": $prediction,
  "question": $question,
  "secondary": $secondary,
);

.thought-card {
  border-radius: 8px;
  border-left: 4px solid;
  overflow: hidden;
}
@each $name, $value in $card-types {
  .thought-card--#{$name} {
    --card-type: #{$value};
    border-left-color: var(--card-type);
  }
}
.body--dark .thought-card {
  background: $dark;
}
.thought-card__body {
  padding: 14px 16px 8px;
}
.thought-card__body:focus-visible {
  outline: 2px solid var(--card-ink);
  outline-offset: -2px;
}
.thought-card__header {
  gap: 8px;
  font-size: 0.85rem;
  margin-bottom: 8px;
}
.thought-card__speaker--link {
  color: inherit;
  text-decoration: none;
}
.thought-card__speaker--link:hover,
.thought-card__speaker--link:focus-visible {
  text-decoration: underline;
}
.body--dark .thought-card__speaker {
  color: #fff;
}
.thought-card__muted {
  opacity: 0.62;
}
/* A peer's thought names its node on a line of its own, under the speaker. */
.thought-card__node {
  margin: -2px 0 4px;
  font-size: 0.8rem;
}
.thought-card__parent-link {
  cursor: pointer;
  border-radius: 4px;
}
.thought-card__parent-link:focus-visible {
  outline: 2px solid currentColor;
}
.thought-card__comparison {
  padding: 0 16px 12px;
}
.thought-card__parent {
  gap: 2px;
  margin-bottom: 6px;
}

.thought-card__references {
  gap: 4px;
  margin-top: 8px;
}
.thought-card__last-reply {
  align-self: flex-start;
  margin-top: 6px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.thought-card__last-reply:hover {
  text-decoration: underline;
}
.thought-card__mention {
  padding: 0 3px;
  border-radius: 4px;
  font-weight: 500;
  // In the thought's own type colour, as a readable ink.
  color: var(--card-ink, var(--jot-primary-ink));
  background: rgba(127, 127, 127, 0.14); /* translucent-ok: on the card */
}
.thought-card__mention--link {
  text-decoration: none;
}
.thought-card__mention--link:hover {
  text-decoration: underline;
}
.thought-card__mention--unknown {
  font-style: italic;
  opacity: 0.8;
}
.thought-card__text {
  font-size: 1.02rem;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.thought-card__footer {
  gap: 10px;
  padding: 0 6px 6px 16px;
  font-size: 0.8rem;
}
// The meters take what the icons and actions leave, and shrink rather than
// wrap. The counts keep a fixed width, so every card in the feed gives its
// meters the same length and they line up.
.thought-card__meters {
  flex: 1 1 0;
  min-width: 0;
  gap: 12px;
}
.thought-card__actions {
  flex: none;
  overflow: visible;
}
.thought-card__action {
  padding: 4px 10px;
}
.thought-card__actions :deep(.thought-card__action:last-child) {
  padding: 4px 6px;
}
.thought-card__badge-count {
  top: -2px;
  right: -6px;
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;
}
/* The open button: the strip's whole right end, flush with its edges. */
</style>

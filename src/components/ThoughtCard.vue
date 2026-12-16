<template>
  <q-card ref="root" flat class="thought-card" :class="`thought-card--${colors.color}`">
    <div
      data-test="open"
      class="thought-card__body cursor-pointer"
      role="link"
      tabindex="0"
      @click="$emit('open', entry)"
      @keydown.enter="$emit('open', entry)"
      @keydown.space.prevent="$emit('open', entry)"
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
          :title="speakerTip"
          @click.stop
          @keydown.enter.stop
          @keydown.space.stop
        >{{ speaker }}</router-link>
        <span v-else data-test="speaker" class="thought-card__speaker text-weight-medium ellipsis" :title="entry.speaker_id">{{
          speaker
        }}</span>
        <span v-if="entry.domain" data-test="domain" class="thought-card__muted no-wrap" :aria-label="domainTip">
          · {{ label(entry.domain) }}
          <q-tooltip>{{ domainTip }}</q-tooltip>
        </span>
        <q-space />
        <q-icon
          v-if="entry.remote"
          data-test="remote"
          class="thought-card__muted"
          size="18px"
          role="img"
          :name="icons.remote"
          :aria-label="remoteLabel"
        >
          <q-tooltip>{{ remoteLabel }}</q-tooltip>
        </q-icon>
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
      <div v-if="references.length" data-test="references" class="thought-card__references column">
        <thought-strip
          v-for="item in references"
          :key="String(item.id)"
          :data-test="item.entry ? 'reference' : 'reference-unavailable'"
          :type="item.entry?.type"
          :icon="item.entry ? icons.reference : icons.unavailable"
          one-line
          :full="isExpanded(item)"
          :caption="item.entry && isExpanded(item) ? referenceCaption(item.entry) : ''"
          :class="['thought-card__reference cursor-pointer', { 'text-grey': !item.entry }]"
          role="button"
          tabindex="0"
          :aria-expanded="String(isExpanded(item))"
          @click.stop="toggleReference(item)"
          @keydown.enter.stop="toggleReference(item)"
          @keydown.space.stop.prevent="toggleReference(item)"
        >
          <template v-if="item.entry">{{ plain(item.entry.thought) }}</template>
          <template v-else>
            {{ t("Reference unavailable") }}
          </template>
          <template v-if="!item.entry && isExpanded(item)" #footer>
            <div data-test="reference-why" class="text-caption thought-card__reference-why jot-selectable">
              {{ whyUnavailable(item) }}
            </div>
          </template>
          <template v-else-if="isExpanded(item)" #footer>
            <div data-test="reference-meta" class="thought-card__reference-meta row items-center no-wrap">
              <score-meter
                v-for="score in ownScores(item.entry)"
                :key="score.name"
                :data-test="`reference-${score.name}`"
                :icon="score.icon"
                :tip="score.tip"
                :fill="score.fill"
                :striped="score.striped"
                :color="typeColor(item.entry.type).color"
              />
              <span data-test="reference-time" class="text-caption text-grey-7 thought-card__reference-time">
                {{ relativeTime(item.entry.timestamp, locale) }}
                <q-tooltip>{{ formatTimestamp(item.entry.timestamp) }}</q-tooltip>
              </span>
            </div>
          </template>
          <template v-if="item.entry" #actions>
            <q-btn
              data-test="reference-open"
              class="thought-strip__action"
              flat
              size="sm"
              :icon="icons.open_external"
              :aria-label="t('Open thought')"
              @click.stop="$emit('open-reference', item.id)"
              @keydown.enter.stop
              @keydown.space.stop
            >
              <q-tooltip>{{ t("Open thought") }}</q-tooltip>
            </q-btn>
          </template>
        </thought-strip>
      </div>
      <div data-test="thought" class="thought-card__text jot-selectable">
        <template v-for="(part, i) in textParts" :key="i">
          <router-link
            v-if="part.mention && mentionLink(part.mention)"
            data-test="mention"
            class="thought-card__mention thought-card__mention--link"
            :to="mentionLink(part.mention)"
            :title="t('speakerFilterTip', { name: part.mention.name })"
            @click.stop
            @keydown.enter.stop
            @keydown.space.stop
            >{{ mentionLabel(part.mention) }}</router-link
          ><span
            v-else-if="part.mention"
            data-test="mention"
            class="thought-card__mention"
            :class="{ 'thought-card__mention--unknown': !part.mention.name && part.mention.kind === 'user' }"
            >{{ mentionLabel(part.mention) }}<q-tooltip v-if="!part.mention.name || part.mention.kind === 'speaker'">{{ mentionTip(part.mention) }}</q-tooltip></span
          ><template v-else>{{ part.text }}</template>
        </template>
      </div>
    </div>

    <div class="thought-card__footer row items-center no-wrap">
      <div class="thought-card__meters row items-center no-wrap">
        <score-meter
          v-for="score in scores"
          :key="score.name"
          :data-test="score.name"
          :icon="score.icon"
          :tip="score.tip"
          :fill="score.fill"
          :mark="score.mark"
          :striped="score.striped"
          :color="colors.color"
        />
      </div>
      <q-btn-group flat class="thought-card__actions">
        <q-btn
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
      v-if="shareOpen"
      :model-value="shareOpen"
      :entry="entry"
      @update:model-value="setShareOpen"
      @click.stop
    />
    <request-feedback-dialog
      v-if="feedbackOpen"
      :model-value="feedbackOpen"
      :entry="entry"
      @update:model-value="setFeedbackOpen"
      @click.stop
    />
  </q-card>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { useChatStore } from "stores/chat";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { formatTimestamp, relativeTime } from "src/utils/relative-time.js";
import { queryFromFilters, speakerRoute } from "src/utils/feed-query.js";
import { DEFAULT_FILTERS } from "src/stores/feed.js";
import { ownNodeId } from "src/utils/node-id.js";
import { averageVote } from "src/utils/average-vote.js";
import { useComposerStore } from "src/stores/composer.js";
import { useSessionStore } from "src/stores/session.js";
import { useRoute, useRouter } from "vue-router";
import { COMPOSE_HASH } from "src/composables/compose-dialog.js";
import { useRouteDialog } from "src/composables/route-dialog.js";
import RequestFeedbackDialog from "components/RequestFeedbackDialog.vue";
import ShareDialog from "components/ShareDialog.vue";
import ThoughtStrip from "components/ThoughtStrip.vue";
import { mentionLabel, mentionParts, mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import { typeColor } from "src/utils/type-color.js";
import ScoreMeter from "components/ScoreMeter.vue";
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
 * count, and a tick on each meter where the votes' average sits.
 */
export default defineComponent({
  name: "ThoughtCard",
  components: { ScoreMeter, RequestFeedbackDialog, ShareDialog, ThoughtStrip },
  props: {
    entry: { type: Object, required: true },
    // The thoughts it cites, `{ id, entry }` or `{ id, unavailable }`, shown above its text.
    references: { type: Array, default: () => [] },
    peerName: { type: String, default: "" },
    replyDisabled: { type: Boolean, default: false },
    // Which of this thought's forms is open below it: 'reply', 'vote' or null.
    active: { type: String, default: null },
  },
  emits: ["open", "reply", "vote", "open-reference"],
  setup(props) {
    const { t, locale } = useI18n();
    const voteSummaries = useVoteSummariesStore();
    const composer = useComposerStore();
    const session = useSessionStore();
    const route = useRoute();
    const router = useRouter();
    // One dialog per thought, so Back closes the one this card opened.
    const { open: feedbackOpen, setOpen: setFeedbackOpen } = useRouteDialog(
      () => `feedback-${props.entry.peer_id ? `${props.entry.peer_id}-` : ""}${props.entry.stake_id || props.entry.id}`
    );
    const { open: shareOpen, setOpen: setShareOpen } = useRouteDialog(
      () => `share-${props.entry.peer_id ? `${props.entry.peer_id}-` : ""}${props.entry.stake_id || props.entry.id}`
    );
    // Rhizome shares only non-private thoughts, and only a staker may ask.
    const canShare = computed(() => props.entry.tier !== "private");
    const canAskIris = computed(() => session.access?.use_agents === true);
    const irisName = useIrisName();

    /** Points the next chat message at this thought and opens the chat. */
    function askIris() {
      useChatStore().attach(props.entry);
      router.push("/chat");
    }
    const canRequestFeedback = computed(() => props.entry.tier !== "private" && session.canStake);

    /** Cites this thought in the compose draft and opens it, keeping the feed's filters. */
    function reference() {
      const { entry } = props;
      composer.addReference(
        entry.remote
          ? { id: entry.stake_id || entry.id, peer_id: entry.peer_id, preview: entry.thought, type: entry.type }
          : { id: entry.id, preview: entry.thought, type: entry.type }
      );
      router.push({ path: "/", query: route.path === "/" ? route.query : {}, hash: COMPOSE_HASH });
    }
    const root = ref(null);

    // A thought's own verity and valence, as meters, without the votes' average.
    function ownScores(entry) {
      const { type, verity, valence } = entry;
      const hasVerity = type !== "question" && isScore(verity);
      const hasValence = isScore(valence);
      return [
        {
          name: "verity",
          icon: ICONS.verity,
          tip: type === "question" ? t("Questions have no verity") : t("verityTip", { value: hasVerity ? `${Math.round(verity * 100)}%` : "—" }),
          fill: percent(hasVerity ? verity : 0),
          striped: type === "question",
        },
        {
          name: "valence",
          icon: ICONS.valence,
          tip: t("valenceTip", { value: hasValence ? signed(valence) : "—" }),
          fill: percent(hasValence ? (valence + 1) / 2 : 0),
        },
      ];
    }

    // A cited thought unfolds in place, whole, with who staked it and as what;
    // one that could not be read unfolds to say why.
    const expanded = ref(new Set());
    const isExpanded = (item) => expanded.value.has(String(item.id));
    function toggleReference(item) {
      const next = new Set(expanded.value);
      if (next.has(String(item.id))) next.delete(String(item.id));
      else next.add(String(item.id));
      expanded.value = next;
    }
    const referenceCaption = (entry) =>
      [entry.local_username || entry.username || entry.speaker_id, entry.type && label(entry.type)].filter(Boolean).join(" · ");

    // Why a cited thought could not be read, from its id and the node's answer.
    const STAKE = /^fourthought:stake:([^:]+):(.+)$/;
    function whyUnavailable({ id, reason }) {
      const stake = STAKE.exec(String(id));
      const why = stake
        ? t("referenceElsewhere", { ledger: stake[1].slice(0, 8), number: stake[2] })
        : t("referenceHere", { id });
      return reason ? `${why} ${t("nodeSaid", { reason })}` : why;
    }

    // Discord mentions in the text, named from the thoughts loaded, and the speakers it names.
    const nameOf = useMentionNames();
    const textParts = computed(() => mentionParts(props.entry.thought, nameOf, props.entry.mentions));
    const plain = (text) => mentionText(text, nameOf);
    const mentionTip = ({ kind, id, name }) =>
      kind === "speaker" ? t("mentionPeer", { name }) : t(kind === "channel" ? "mentionChannel" : kind === "role" ? "mentionRole" : "mentionUser", { id });
    // A speaker of this node opens the feed of their thoughts; one on a peer only names them.
    const ownNode = ref(null);
    onMounted(() => {
      if (props.entry.mentions?.length) ownNodeId(session.nodeUrl).then((id) => (ownNode.value = id), () => {});
    });
    const mentionLink = (mention) =>
      mention.kind === "speaker" && ownNode.value && mention.node_id === ownNode.value
        ? { path: "/", query: queryFromFilters({ ...DEFAULT_FILTERS, speaker: mention.speaker_id, speakerName: mention.name }) }
        : null;

    const colors = computed(() => typeColor(props.entry.type));
    // A local speaker's name opens the feed filtered to their thoughts.
    const speakerLink = computed(() => speakerRoute(props.entry, speaker.value));
    const speakerTip = computed(() => `${t("speakerFilterTip", { name: speaker.value || props.entry.speaker_id })} · ${props.entry.speaker_id}`);
    const speaker = computed(() => {
      const { username, local_username: local, speaker_id: id = "" } = props.entry;
      if (username || local) return username || local;
      return id.length > MAX_ID ? `${id.slice(0, MAX_ID - 2)}…` : id;
    });
    const time = computed(() => relativeTime(props.entry.timestamp, locale.value));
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

    const scores = computed(() => {
      const { type, verity, valence } = props.entry;
      const hasVerity = type !== "question" && isScore(verity);
      const hasValence = isScore(valence);
      const average = aggregate.value;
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
                averageNote(avgVerity === null ? "" : `${Math.round(avgVerity * 100)}%`),
          fill: percent(hasVerity ? verity : 0),
          mark: avgVerity === null ? "" : percent(avgVerity),
          // A question has no verity: its track is striped, not empty.
          striped: type === "question",
        },
        {
          name: "valence",
          icon: ICONS.valence,
          tip:
            t("valenceTip", { value: hasValence ? signed(valence) : "—" }) +
            averageNote(avgValence === null ? "" : signed(avgValence)),
          fill: percent(hasValence ? (valence + 1) / 2 : 0),
          mark: avgValence === null ? "" : percent((avgValence + 1) / 2),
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
    const remoteLabel = computed(() => t("remoteFrom", { peer: props.peerName || props.entry.peer_id }));

    // Loads the summary once the card is near the screen (at once without
    // IntersectionObserver).
    let observer = null;
    onMounted(() => {
      const el = root.value?.$el;
      if (typeof IntersectionObserver !== "function" || !el) {
        voteSummaries.request(props.entry);
        return;
      }
      observer = new IntersectionObserver(
        (seen) => {
          if (!seen.some((item) => item.isIntersecting)) return;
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
      remoteLabel,
      root,
      voteCount,
      textParts,
      whyUnavailable,
      ownScores,
      locale,
      typeColor,
      relativeTime,
      formatTimestamp,
      isExpanded,
      toggleReference,
      referenceCaption,
      plain,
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
.thought-card__references {
  gap: 4px;
  margin-bottom: 6px;
}
.thought-card__reference:hover {
  background: rgba(127, 127, 127, 0.14);
}
.thought-card__reference:focus-visible {
  outline: 2px solid var(--jot-primary-ink);
  outline-offset: -2px;
}
.thought-card__mention {
  padding: 0 3px;
  border-radius: 4px;
  font-weight: 500;
  // In the thought's own type colour, as a readable ink.
  color: var(--card-ink, var(--jot-primary-ink));
  background: rgba(127, 127, 127, 0.14);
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
.thought-card__reference-meta {
  gap: 12px;
  margin-top: 6px;
  max-width: 320px;
}
.thought-card__reference-time {
  flex: 0 0 auto;
  white-space: nowrap;
}
.thought-card__reference-why {
  margin-top: 2px;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>

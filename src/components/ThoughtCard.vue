<template>
  <q-card flat class="thought-card" :class="`thought-card--${colors.color}`">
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
          size="22px"
          role="img"
          :color="colors.color"
          :text-color="colors.textColor"
          :icon="icons[entry.type] || icons.category"
          :aria-label="label(entry.type)"
        >
          <q-tooltip>{{ label(entry.type) }}</q-tooltip>
        </q-avatar>
        <span data-test="speaker" class="thought-card__speaker text-weight-medium ellipsis" :title="entry.speaker_id">{{
          speaker
        }}</span>
        <span data-test="time" class="thought-card__muted no-wrap">
          · {{ time }}
          <q-tooltip>{{ entry.timestamp }}</q-tooltip>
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
      </div>
      <div data-test="thought" class="thought-card__text">{{ entry.thought }}</div>
    </div>

    <div class="thought-card__footer row items-center no-wrap">
      <q-icon
        v-if="entry.domain"
        data-test="domain"
        class="thought-card__muted"
        size="18px"
        role="img"
        :name="icons.category"
        :aria-label="domainTip"
      >
        <q-tooltip>{{ domainTip }}</q-tooltip>
      </q-icon>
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
      <span
        v-for="score in scores"
        :key="score.name"
        :data-test="score.name"
        class="thought-card__score row items-center no-wrap"
        role="img"
        :aria-label="score.tip"
      >
        <span class="thought-card__muted" aria-hidden="true">{{ score.symbol }}</span>
        <span class="thought-card__meter" aria-hidden="true">
          <span class="thought-card__fill" :class="`bg-${colors.color}`" :style="{ width: score.fill }" />
        </span>
        <q-tooltip>{{ score.tip }}</q-tooltip>
      </span>
      <q-space />
      <span data-test="replies" class="thought-card__muted row items-center no-wrap" role="img" :aria-label="repliesTip">
        <q-icon :name="icons.replies" size="16px" class="q-mr-xs" />{{ replies }}
        <q-tooltip>{{ repliesTip }}</q-tooltip>
      </span>
      <q-btn
        data-test="reply"
        flat
        round
        dense
        size="sm"
        :icon="icons.reply"
        :aria-label="t('Reply')"
        :disable="replyDisabled"
        @click.stop="$emit('reply', entry)"
      >
        <q-tooltip>{{ t("Reply") }}</q-tooltip>
      </q-btn>
      <q-btn
        data-test="vote"
        flat
        round
        dense
        size="sm"
        :icon="icons.vote"
        :aria-label="t('Vote')"
        @click.stop="$emit('vote', entry)"
      >
        <q-tooltip>{{ t("Vote") }}</q-tooltip>
      </q-btn>
    </div>
  </q-card>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { relativeTime } from "src/utils/relative-time.js";
import { typeColor } from "src/utils/type-color.js";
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
 * its `peer_id` without one. `replyDisabled` disables Reply.
 */
export default defineComponent({
  name: "ThoughtCard",
  props: {
    entry: { type: Object, required: true },
    peerName: { type: String, default: "" },
    replyDisabled: { type: Boolean, default: false },
  },
  emits: ["open", "reply", "vote"],
  setup(props) {
    const { t, locale } = useI18n();

    const colors = computed(() => typeColor(props.entry.type));
    const speaker = computed(() => {
      const { username, local_username: local, speaker_id: id = "" } = props.entry;
      if (username || local) return username || local;
      return id.length > MAX_ID ? `${id.slice(0, MAX_ID - 2)}…` : id;
    });
    const time = computed(() => relativeTime(props.entry.timestamp, locale.value));
    const label = (value) => (KNOWN.has(value) ? t(capitalize(value)) : value);

    const scores = computed(() => {
      const { type, verity, valence } = props.entry;
      const hasVerity = type !== "question" && isScore(verity);
      const hasValence = isScore(valence);
      return [
        {
          name: "verity",
          symbol: "V",
          tip: t("verityTip", { value: hasVerity ? `${Math.round(verity * 100)}%` : "—" }),
          fill: percent(hasVerity ? verity : 0),
        },
        {
          name: "valence",
          symbol: "±",
          tip: t("valenceTip", { value: hasValence ? `${valence > 0 ? "+" : ""}${valence.toFixed(2)}` : "—" }),
          fill: percent(hasValence ? (valence + 1) / 2 : 0),
        },
      ];
    });
    const domainTip = computed(() => t("domainTip", { domain: label(props.entry.domain) }));
    const tierTip = computed(() => t("tierTip", { tier: label(props.entry.tier) }));
    const replies = computed(() => props.entry.reply_count ?? 0);
    const repliesTip = computed(() => t("replyCount", replies.value));
    const remoteLabel = computed(() => t("remoteFrom", { peer: props.peerName || props.entry.peer_id }));

    return {
      t,
      icons: ICONS,
      colors,
      speaker,
      time,
      label,
      scores,
      domainTip,
      tierTip,
      replies,
      repliesTip,
      remoteLabel,
    };
  },
});
</script>

<style lang="scss" scoped>
$card-types: (
  "statement": $statement,
  "reflection": $reflection,
  "prediction": $prediction,
  "question": $question,
  "primary": $primary,
);

.thought-card {
  border-radius: 8px;
  border-left: 4px solid;
  overflow: hidden;
}
@each $name, $value in $card-types {
  .thought-card--#{$name} {
    border-left-color: $value;
  }
}
.body--dark .thought-card {
  background: $dark;
}
.thought-card__body {
  padding: 14px 16px 8px;
}
.thought-card__body:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: -2px;
}
.thought-card__header {
  gap: 8px;
  font-size: 0.85rem;
  margin-bottom: 8px;
}
.body--dark .thought-card__speaker {
  color: #fff;
}
.thought-card__muted {
  opacity: 0.62;
}
.thought-card__text {
  font-size: 1.02rem;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.thought-card__footer {
  gap: 12px;
  padding: 2px 8px 8px 16px;
  font-size: 0.8rem;
}
.thought-card__score {
  gap: 5px;
}
.thought-card__meter {
  position: relative;
  display: inline-block;
  width: 46px;
  height: 5px;
  border-radius: 3px;
  background: rgba(127, 127, 127, 0.3);
  overflow: hidden;
}
.thought-card__fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 3px;
}
</style>

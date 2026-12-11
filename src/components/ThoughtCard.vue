<template>
  <q-card flat bordered class="thought-card">
    <div
      data-test="open"
      class="thought-card__body cursor-pointer q-pa-md column q-gutter-y-sm"
      role="link"
      tabindex="0"
      @click="$emit('open', entry)"
      @keydown.enter="$emit('open', entry)"
      @keydown.space.prevent="$emit('open', entry)"
    >
      <div class="row items-center no-wrap q-gutter-x-sm text-caption">
        <span data-test="speaker" class="text-weight-medium ellipsis" :title="entry.speaker_id">{{ speaker }}</span>
        <span data-test="time" class="text-grey" :title="entry.timestamp">{{ time }}</span>
        <q-space />
        <q-badge v-if="entry.remote" data-test="remote" color="secondary" :label="remoteLabel" />
      </div>
      <div data-test="thought" class="text-body1 thought-card__text">{{ entry.thought }}</div>
      <div class="row items-center q-gutter-xs">
        <q-chip v-if="entry.type" data-test="type" dense square :icon="icons[entry.type]" :label="label(entry.type)" />
        <q-chip v-if="entry.domain" data-test="domain" dense square :icon="icons.category" :label="label(entry.domain)" />
        <q-chip v-if="entry.tier" data-test="tier" dense square :icon="icons[entry.tier]" :label="label(entry.tier)" />
      </div>
      <div class="row q-gutter-x-md text-caption text-grey">
        <span data-test="verity">{{ t("Verity") }} {{ verity }}</span>
        <span data-test="valence">{{ t("Valence") }} {{ valence }}</span>
      </div>
    </div>
    <q-card-actions class="q-pt-none">
      <span data-test="replies" class="text-caption q-px-sm" :aria-label="`${t('Replies')}: ${replies}`">
        <q-icon :name="icons.replies" size="xs" /> {{ replies }}
      </span>
      <q-space />
      <q-btn
        data-test="reply"
        flat
        dense
        no-caps
        :icon="icons.reply"
        :label="t('Reply')"
        :disable="replyDisabled"
        @click.stop="$emit('reply', entry)"
      />
      <q-btn data-test="vote" flat dense no-caps :icon="icons.vote" :label="t('Vote')" @click.stop="$emit('vote', entry)" />
    </q-card-actions>
  </q-card>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { relativeTime } from "src/utils/relative-time.js";
import ICONS from "src/icons.js";

const KNOWN = new Set([...ALLOWED_TYPES, ...ALLOWED_DOMAINS, ...ALLOWED_TIERS]);
const MAX_ID = 12;

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);
const isScore = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * One thought in a list. The body opens the thread (click, Enter or Space);
 * Reply and Vote emit their own events without opening it. Questions carry no
 * verity, so theirs shows as a dash. A remote entry is labelled with
 * `peerName`, or its `peer_id` without one. `replyDisabled` disables Reply.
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

    const speaker = computed(() => {
      const { username, local_username: local, speaker_id: id = "" } = props.entry;
      if (username || local) return username || local;
      return id.length > MAX_ID ? `${id.slice(0, MAX_ID - 2)}…` : id;
    });
    const time = computed(() => relativeTime(props.entry.timestamp, locale.value));
    const label = (value) => (KNOWN.has(value) ? t(capitalize(value)) : value);
    const verity = computed(() => {
      const { type, verity: value } = props.entry;
      return type !== "question" && isScore(value) ? `${Math.round(value * 100)}%` : "—";
    });
    const valence = computed(() => {
      const value = props.entry.valence;
      if (!isScore(value)) return "—";
      return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
    });
    const replies = computed(() => props.entry.reply_count ?? 0);
    const remoteLabel = computed(() => t("remoteFrom", { peer: props.peerName || props.entry.peer_id }));

    return { t, icons: ICONS, speaker, time, label, verity, valence, replies, remoteLabel };
  },
});
</script>

<style scoped>
.thought-card__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.thought-card__body:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: -2px;
}
</style>

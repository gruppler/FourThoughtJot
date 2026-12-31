<template>
  <thought-strip
    :data-test="unavailable ? 'reference-unavailable' : 'reference'"
    :type="shown?.type"
    :icon="unavailable ? icons.unavailable : thread ? icons.thread : icons.reference"
    one-line
    :full="expanded"
    :caption="[thread && t('Whole thread'), known && expanded && caption(known)].filter(Boolean).join(' · ')"
    :class="['thought-reference', { 'cursor-pointer': !passive, 'text-grey': unavailable }]"
    :role="passive ? undefined : 'button'"
    :tabindex="passive ? undefined : 0"
    :aria-expanded="passive ? undefined : String(expanded)"
    @click="passive || ($event.stopPropagation(), toggle())"
    @keydown.enter="passive || ($event.stopPropagation(), toggle())"
    @keydown.space="passive || ($event.stopPropagation(), $event.preventDefault(), toggle())"
  >
    <!-- Read with the rest of its thread: a line of the same height until it comes. -->
    <q-skeleton v-if="loading" data-test="reference-pending" type="text" width="70%" />
    <template v-else-if="unavailable">{{ t("Reference unavailable") }}</template>
    <template v-else>{{ plain(shown?.thought) || `#${id}` }}</template>
    <template v-if="brief && expanded && known" #caption>
      {{ caption(known) }} ·
      <span data-test="reference-time">
        {{ relativeTime(known.timestamp, locale, now) }}
        <q-tooltip>{{ formatTimestamp(known.timestamp) }}</q-tooltip>
      </span>
    </template>
    <template v-else-if="expanded && !known && !unavailable && !thread" #caption>
      <q-skeleton type="text" width="35%" class="thought-reference__caption-skeleton" />
    </template>
    <template v-if="unavailable && expanded" #footer>
      <div data-test="reference-why" class="text-caption thought-reference__why jot-selectable">
        {{ whyUnavailable }}
      </div>
    </template>
    <template v-else-if="expanded && known && !brief" #footer>
      <div data-test="reference-meta" class="thought-reference__meta row items-center no-wrap">
        <score-meter
          v-for="score in scores(known)"
          :key="score.name"
          :data-test="`reference-${score.name}`"
          :icon="score.icon"
          :tip="score.tip"
          :fill="score.fill"
          :striped="score.striped"
          :color="typeColor(known.type).color"
        />
        <span data-test="reference-time" class="text-caption text-grey-7 thought-reference__time">
          {{ relativeTime(known.timestamp, locale, now) }}
          <q-tooltip>{{ formatTimestamp(known.timestamp) }}</q-tooltip>
        </span>
      </div>
    </template>
    <!-- The size of what it waits for, so the strip does not grow when that comes. -->
    <template v-else-if="expanded && !brief" #footer>
      <div data-test="reference-loading" class="thought-reference__meta row items-center no-wrap">
        <q-skeleton type="text" class="col thought-reference__meta-skeleton" />
      </div>
    </template>
    <template v-if="!passive" #actions>
      <q-btn
        v-if="!unavailable"
        data-test="reference-open"
        class="thought-strip__action"
        flat
        size="sm"
        :icon="icons.open_external"
        :aria-label="t('Open thought')"
        @click.stop="$emit('open')"
        @keydown.enter.stop
        @keydown.space.stop
      >
        <q-tooltip>{{ t("Open thought") }}</q-tooltip>
      </q-btn>
      <slot name="actions" />
    </template>
  </thought-strip>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { formatTimestamp, relativeTime } from "src/utils/relative-time.js";
import { speakerName } from "src/utils/speaker-name.js";
import { useNow } from "src/composables/now.js";
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import { typeColor } from "src/utils/type-color.js";
import { useRhizome } from "src/services/rhizome/index.js";
import ScoreMeter from "components/ScoreMeter.vue";
import ThoughtStrip from "components/ThoughtStrip.vue";
import ICONS from "src/icons.js";

const KNOWN = new Set([...ALLOWED_TYPES, ...ALLOWED_DOMAINS, ...ALLOWED_TIERS]);
const capitalize = (word) => word[0].toUpperCase() + word.slice(1);
const isScore = (value) => typeof value === "number" && Number.isFinite(value);
const percent = (fraction) => `${Math.round(fraction * 1000) / 10}%`;
const signed = (value) => `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
const STAKE = /^fourthought:stake:([^:]+):(.+)$/;

/**
 * A thought cited by another, or referred to Iris: one line in its type's
 * colour that unfolds in place (click, Enter or Space) to the whole text,
 * who staked it and as what, its own verity and valence, and when. Its Open
 * button emits `open`; more buttons go in the `actions` slot.
 *
 * `entry` is the thought as read, or null when it could not be (`reason`
 * then says why, if the node did). Without an `entry`, `preview` (`{ type,
 * thought }`) is shown, and the thought is read from the node (through
 * `peerId` when set) the first time it unfolds. While it waits, skeletons
 * hold the place of what is still to come, so the strip keeps its size;
 * `loading` draws the whole strip as one, for a page still reading it.
 */
export default defineComponent({
  name: "ThoughtReference",
  components: { ScoreMeter, ThoughtStrip },
  props: {
    id: { type: [String, Number], required: true },
    peerId: { type: String, default: null },
    entry: { type: Object, default: undefined },
    reason: { type: String, default: "" },
    preview: { type: Object, default: null },
    // Still being read by the page (with its thread): drawn as a skeleton, and not unfolded.
    loading: { type: Boolean, default: false },
    // Shown unfolded from the start, its thought read at once.
    unfolded: { type: Boolean, default: false },
    // Only shown, as a link's preview: unfolded, with nothing to click, since the link opens it.
    passive: { type: Boolean, default: false },
    // Stands for the whole thread it is in, and says so.
    thread: { type: Boolean, default: false },
    // Without its own scores: its time follows who staked it, as a vote shows the thought voted on.
    brief: { type: Boolean, default: false },
  },
  emits: ["open"],
  setup(props) {
    const { t, locale } = useI18n();
    const now = useNow();
    const nameOf = useMentionNames();
    const plain = (text) => mentionText(text ?? "", nameOf);

    const expanded = ref(props.unfolded || props.passive);
    const read = ref(undefined);
    const readReason = ref("");
    const known = computed(() => props.entry ?? read.value ?? null);
    const unavailable = computed(() => props.entry === null || read.value === null);
    const shown = computed(() => known.value ?? props.preview);

    async function load() {
      if (props.entry !== undefined || read.value !== undefined) return;
      try {
        const { entry } = await useRhizome().reference(props.id, props.peerId ?? undefined);
        read.value = entry ?? null;
      } catch (err) {
        read.value = null;
        readReason.value = err?.message ?? "";
      }
    }
    if (props.unfolded || props.passive) load();
    function toggle() {
      if (props.loading) return;
      expanded.value = !expanded.value;
      if (expanded.value) load();
    }

    const label = (value) => (KNOWN.has(value) ? t(capitalize(value)) : value);
    const caption = (entry) =>
      [speakerName(entry.local_username || entry.username || entry.speaker_id), entry.type && label(entry.type)].filter(Boolean).join(" · ");

    // A thought's own verity and valence, as meters, without the votes' average.
    function scores(entry) {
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

    // Why it could not be read, from its id and the node's answer.
    const whyUnavailable = computed(() => {
      const stake = STAKE.exec(String(props.id));
      const why = stake
        ? t("referenceElsewhere", { ledger: stake[1].slice(0, 8), number: stake[2] })
        : t("referenceHere", { id: props.id });
      const reason = props.reason || readReason.value;
      return reason ? `${why} ${t("nodeSaid", { reason })}` : why;
    });

    return {
      t, locale, now, icons: ICONS, plain, expanded, known, unavailable, shown, toggle, caption, scores,
      whyUnavailable, typeColor, relativeTime, formatTimestamp,
    };
  },
});
</script>

<style scoped lang="scss">
.thought-reference:hover {
  background: var(--jot-surface-hover);
}
.thought-reference:focus-visible {
  outline: 2px solid var(--jot-primary-ink);
  outline-offset: -2px;
}
.thought-reference__meta {
  gap: 12px;
  margin-top: 6px;
  max-width: 320px;
}
.thought-reference__meta-skeleton {
  height: 20px;
}
.thought-reference__caption-skeleton {
  display: inline-block;
  vertical-align: middle;
}
.thought-reference__time {
  flex: 0 0 auto;
  white-space: nowrap;
}
.thought-reference__why {
  margin-top: 2px;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>

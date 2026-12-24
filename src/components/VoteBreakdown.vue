<template>
  <div class="vote-breakdown jot-stack" :class="`vote-breakdown--${typeName}`">
    <div class="vote-breakdown__strips" aria-hidden="true">
      <div v-for="strip in strips" :key="strip.name" class="vote-breakdown__strip row items-center no-wrap" :data-test="`strip-${strip.name}`">
        <span class="vote-breakdown__axis text-caption">{{ strip.label }}</span>
        <span class="vote-breakdown__track" :class="{ 'vote-breakdown__track--centred': strip.centred }">
          <span
            v-for="mark in strip.marks"
            :key="mark.key"
            class="vote-breakdown__mark"
            :class="`vote-breakdown__mark--${mark.kind}`"
            :style="{ left: `${mark.at}%` }"
            :data-test="`mark-${mark.kind}`"
          />
        </span>
      </div>
      <div class="vote-breakdown__legend row items-center text-caption text-grey">
        <span><span class="vote-breakdown__key vote-breakdown__mark--original" />{{ t("Original") }}</span>
        <span v-if="average"><span class="vote-breakdown__key vote-breakdown__mark--average" />{{ t("Average") }}</span>
        <span v-if="voterRows.length"><span class="vote-breakdown__key vote-breakdown__mark--voter" />{{ t("Votes") }}</span>
        <span><span class="vote-breakdown__key vote-breakdown__mark--yours" />{{ valuesLabel || t("Your vote") }}</span>
      </div>
    </div>

    <table class="vote-breakdown__table text-caption" data-test="vote-table">
      <thead>
        <tr class="text-grey">
          <th scope="col" class="text-left">{{ t("Who") }}</th>
          <th v-if="!isQuestion" scope="col" class="text-right">{{ t("Verity") }}</th>
          <th scope="col" class="text-right">{{ t("Valence") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.key" :class="`vote-breakdown__row--${row.kind}`" :data-test="`row-${row.kind}`">
          <th scope="row" class="text-left">
            <span class="vote-breakdown__name">{{ row.label }}</span>
            <span v-if="row.detail" class="text-grey"> · {{ row.detail }}</span>
          </th>
          <td v-if="!isQuestion" class="text-right">
            {{ percent(row.verity) }}
            <span v-if="row.kind !== 'original'" class="vote-breakdown__delta text-grey">{{ points(row.verity, original.verity) }}</span>
          </td>
          <td class="text-right">
            {{ signed(row.valence) }}
            <span v-if="row.kind !== 'original'" class="vote-breakdown__delta text-grey">{{ change(row.valence, original.valence) }}</span>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-if="peerThought && !valuesLabel" data-test="no-voters" class="text-caption text-grey">
      {{ t("Individual votes are not shared for a peer's thought") }}
    </div>
    <div v-else-if="voters && !voterRows.length && !mineRow && !valuesLabel" data-test="no-votes" class="text-caption text-grey">
      {{ t("No votes yet") }}
    </div>
  </div>
</template>

<script>
import { averageVote } from "src/utils/average-vote.js";
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";
import { relativeTime } from "src/utils/relative-time.js";
import { speakerName } from "src/utils/speaker-name.js";
import { useNow } from "src/composables/now.js";
import { typeColor } from "src/utils/type-color.js";

const isScore = (value) => typeof value === "number" && Number.isFinite(value);
const sign = (value) => (value > 0 ? "+" : value < 0 ? "−" : "±");

/**
 * How a thought's votes compare with its original scores: a verity strip
 * (0–100%) and a valence strip (−1…+1) marking the original, the average,
 * each voter and the vote being set (`values`), then a table of the same with
 * each vote's change from the original. Verity is left out for questions.
 * `voters` is `latestVoters` output, `null` while loading or where the node
 * does not list a peer thought's voters.
 *
 * With `valuesLabel`, `values` is someone's cast vote rather than the one being
 * set: it is named so, gets a row of its own with its change from the
 * original, and my vote and the voter notes are left out.
 */
export default defineComponent({
  name: "VoteBreakdown",
  props: {
    entry: { type: Object, default: null },
    summary: { type: Object, default: null },
    voters: { type: Array, default: null },
    values: { type: Object, required: true },
    valuesLabel: { type: String, default: "" },
  },
  setup(props) {
    const { t, locale } = useI18n();
    const now = useNow();
    const session = useSessionStore();

    const isQuestion = computed(() => props.entry?.type === "question");
    // The thought's type colour name (`secondary` when unknown), for its "your vote" circles.
    const typeName = computed(() => typeColor(props.entry?.type).color);
    // A peer thought whose voters the node could not list (an older node).
    const peerThought = computed(() => Boolean(props.entry?.remote) && !props.voters);
    const original = computed(() => props.summary?.original ?? { verity: props.entry?.verity, valence: props.entry?.valence });
    const mine = computed(() => props.summary?.mine ?? null);
    // Each speaker's latest vote, as Rhizome averages them: without the original.
    const average = computed(() =>
      averageVote({ aggregate: props.summary?.aggregate, question: props.entry?.type === "question" })
    );
    const isMe = (voter) => Boolean(session.speakerId) && voter.speakerId === session.speakerId;

    // My row shows the vote I cast here, which the listing may not have yet.
    const mineRow = computed(() => {
      if (props.valuesLabel) return null;
      const listed = props.voters?.find(isMe);
      if (!mine.value && !listed) return null;
      const status = props.summary?.pending ? t("Sending") : props.summary?.queued ? t("In the outbox") : null;
      return {
        key: "mine",
        kind: "mine",
        label: t("You"),
        detail: status ?? when(listed?.timestamp),
        verity: mine.value?.verity ?? listed.verity,
        valence: mine.value?.valence ?? listed.valence,
      };
    });

    const when = (timestamp) => relativeTime(timestamp, locale.value, now.value) || null;

    const voterRows = computed(() =>
      (props.voters ?? [])
        .filter((voter) => !isMe(voter))
        .map((voter) => ({
          key: `voter-${voter.speakerId}`,
          kind: voter.iris ? "iris" : "voter",
          label: speakerName(voter.name),
          detail: voter.iris ? "Iris" : when(voter.timestamp),
          verity: voter.verity,
          valence: voter.valence,
        })),
    );

    const rows = computed(() => {
      const list = [
        {
          key: "original",
          kind: "original",
          label: t("Original"),
          detail: speakerName(props.entry?.username) || null,
          ...original.value,
        },
      ];
      if (average.value) {
        list.push({ key: "average", kind: "average", label: t("Average"), detail: t("voteCount", average.value.votes), ...average.value });
      }
      // Without the voter list (a peer's thought) Iris shows from the summary.
      const iris = props.summary?.iris;
      if (iris && !voterRows.value.some((row) => row.kind === "iris")) {
        list.push({ key: "iris", kind: "iris", label: "Iris", detail: null, ...iris });
      }
      if (props.valuesLabel) {
        list.push({ key: "vote", kind: "vote", label: props.valuesLabel, detail: null, verity: props.values.verity, valence: props.values.valence });
      }
      if (mineRow.value) list.push(mineRow.value);
      return list.concat(voterRows.value);
    });

    const clampPercent = (value) => Math.round(Math.min(100, Math.max(0, value)) * 100) / 100;
    const verityAt = (value) => clampPercent(value * 100);
    const valenceAt = (value) => clampPercent(((value + 1) / 2) * 100);

    const strips = computed(() => {
      const marks = (score, at) => {
        const list = [];
        const add = (key, kind, value) => {
          if (isScore(value)) list.push({ key, kind, at: at(value) });
        };
        for (const row of voterRows.value) add(row.key, "voter", row[score]);
        add("original", "original", original.value?.[score]);
        add("average", "average", average.value?.[score]);
        add("yours", "yours", props.values[score]);
        return list;
      };
      const list = [];
      if (!isQuestion.value) list.push({ name: "verity", label: t("Verity"), centred: false, marks: marks("verity", verityAt) });
      list.push({ name: "valence", label: t("Valence"), centred: true, marks: marks("valence", valenceAt) });
      return list;
    });

    const percent = (value) => (isScore(value) ? `${Math.round(value * 100)}%` : "—");
    const signed = (value) => (isScore(value) ? `${value > 0 ? "+" : ""}${value.toFixed(2)}` : "—");
    const points = (value, from) => {
      if (!isScore(value) || !isScore(from)) return "";
      const delta = Math.round((value - from) * 100);
      return `${sign(delta)}${Math.abs(delta)}`;
    };
    const change = (value, from) => {
      if (!isScore(value) || !isScore(from)) return "";
      const delta = Math.round((value - from) * 100) / 100;
      return `${sign(delta)}${Math.abs(delta).toFixed(2)}`;
    };

    return {
      average, t, isQuestion, peerThought, original, rows, voterRows, mineRow, strips, percent, signed, points, change, typeName };
  },
});
</script>

<style scoped>
/* Its marks (tracks and legend) stack among themselves, never over the page's sticky bars. */
.vote-breakdown {
  isolation: isolate;
}
.vote-breakdown__strips {
  display: grid;
  gap: 6px;
}
.vote-breakdown__strip {
  gap: 8px;
}
.vote-breakdown__axis {
  width: 56px;
  opacity: 0.72;
}
.vote-breakdown__track {
  position: relative;
  flex: 1;
  height: 14px;
}
.vote-breakdown__track::before {
  content: "";
  position: absolute;
  inset: 6px 0 auto;
  height: 2px;
  border-radius: 1px;
  background: rgba(127, 127, 127, 0.35); /* translucent-ok: on the vote dialog */
}
.vote-breakdown__track--centred::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 2px;
  width: 1px;
  height: 10px;
  background: rgba(127, 127, 127, 0.6); /* translucent-ok: on the vote dialog */
}
.vote-breakdown__mark {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
}
.vote-breakdown__mark--voter {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.4;
}
.vote-breakdown__mark--original {
  width: 9px;
  height: 9px;
  border: 2px solid currentColor;
  transform: translate(-50%, -50%) rotate(45deg);
  z-index: 1;
}
.vote-breakdown__mark--average {
  width: 3px;
  height: 14px;
  border-radius: 1px;
  background: currentColor;
  z-index: 2;
}
.vote-breakdown__mark--yours {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  /* The thought's type ink (set per type in app.scss); neutral when the type is unknown. */
  border: 2px solid var(--card-ink, var(--q-secondary));
  z-index: 3;
}
.vote-breakdown__legend {
  gap: 12px;
  padding-left: 64px;
}
.vote-breakdown__key {
  position: relative;
  display: inline-block;
  margin-right: 5px;
  vertical-align: middle;
  transform: none;
  box-shadow: none;
}
.vote-breakdown__key.vote-breakdown__mark--original {
  transform: rotate(45deg) scale(0.8);
}
.vote-breakdown__key.vote-breakdown__mark--average {
  height: 10px;
}
.vote-breakdown__table {
  width: 100%;
  border-collapse: collapse;
}
.vote-breakdown__table th,
.vote-breakdown__table td {
  padding: 2px 0;
  font-weight: normal;
  white-space: nowrap;
}
.vote-breakdown__table tbody th {
  white-space: normal;
}
.vote-breakdown__table td {
  padding-left: 12px;
  font-variant-numeric: tabular-nums;
}
.vote-breakdown__row--original .vote-breakdown__name,
.vote-breakdown__row--average .vote-breakdown__name,
.vote-breakdown__row--mine .vote-breakdown__name,
.vote-breakdown__row--vote .vote-breakdown__name {
  font-weight: 600;
}
.vote-breakdown__row--average {
  border-bottom: 1px solid rgba(127, 127, 127, 0.25);
}
.vote-breakdown__delta {
  display: inline-block;
  min-width: 3.6em;
  margin-left: 4px;
  font-size: 0.9em;
}
</style>

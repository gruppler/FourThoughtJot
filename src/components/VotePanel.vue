<template>
  <div class="vote-panel column q-gutter-sm q-pa-md">
    <thought-sliders
      :verity="values.verity"
      :valence="values.valence"
      :disable-verity="isQuestion"
      :type="entry?.type"
      @update:verity="(verity) => set({ verity })"
      @update:valence="(valence) => set({ valence })"
    />

    <div v-if="summary?.aggregate" data-test="aggregate" class="text-caption">
      {{ t("Average") }}: {{ t("Verity") }} {{ percent(summary.aggregate.verity) }} ·
      {{ t("Valence") }} {{ signed(summary.aggregate.valence) }} ·
      {{ t("voteCount", summary.aggregate.count) }}
    </div>
    <div v-if="summary?.original" data-test="original" class="text-caption text-grey">
      {{ t("Original") }}: {{ t("Verity") }} {{ percent(summary.original.verity) }} ·
      {{ t("Valence") }} {{ signed(summary.original.valence) }}
    </div>

    <div v-if="!session.canStake" data-test="cannot-stake" class="text-caption text-warning">
      {{ t("Staking is not enabled for this account") }}
    </div>
    <div v-else-if="summary?.queued" data-test="queued" class="text-caption text-info" role="status">
      {{ t("Vote saved to the outbox") }}
    </div>

    <div class="row justify-end">
      <q-btn
        data-test="cast"
        :color="colors.color"
        :text-color="colors.textColor"
        :label="t('Vote')"
        :loading="Boolean(summary?.pending)"
        :disable="!session.canStake || Boolean(summary?.pending)"
        @click="cast"
      />
    </div>
  </div>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";
import { useThreadStore } from "stores/thread";
import ThoughtSliders from "components/ThoughtSliders.vue";
import { typeColor } from "src/utils/type-color.js";

const DEFAULT = Object.freeze({ verity: 0.5, valence: 0 });
const isScore = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * Voting on one thought of the open thread. The sliders start from my vote,
 * else the aggregate, else the original scores, else the defaults, and follow
 * that until the user moves one. A missing vote summary is loaded on mount.
 * Voting needs stake access; questions vote with verity 0.5. The panel takes
 * the thought's type colour, whatever type the composer has selected.
 */
export default defineComponent({
  name: "VotePanel",
  components: { ThoughtSliders },
  props: {
    entryId: { type: [String, Number], required: true },
  },
  setup(props) {
    const { t } = useI18n();
    const session = useSessionStore();
    const thread = useThreadStore();

    const id = computed(() => String(props.entryId));
    const entry = computed(() => thread.nodes[id.value]);
    const summary = computed(() => thread.votes[id.value]);
    const isQuestion = computed(() => entry.value?.type === "question");
    const colors = computed(() => typeColor(entry.value?.type));

    const start = computed(() => {
      const { mine, aggregate, original } = summary.value ?? {};
      const source = mine ?? aggregate ?? original ?? DEFAULT;
      return {
        verity: isScore(source.verity) ? source.verity : DEFAULT.verity,
        valence: isScore(source.valence) ? source.valence : DEFAULT.valence,
      };
    });
    const edited = ref(null);
    const values = computed(() => ({ ...start.value, ...edited.value }));
    watch(id, () => {
      edited.value = null;
    });

    const set = (patch) => {
      edited.value = { ...values.value, ...patch };
    };

    const percent = (value) =>
      isQuestion.value || !isScore(value) ? "—" : `${Math.round(value * 100)}%`;
    const signed = (value) => (isScore(value) ? `${value > 0 ? "+" : ""}${value.toFixed(2)}` : "—");

    const cast = () => thread.castVote(props.entryId, values.value.verity, values.value.valence);

    if (!summary.value) thread.loadVotes(entry.value?.id ?? props.entryId);

    return { t, session, entry, summary, isQuestion, colors, values, set, percent, signed, cast };
  },
});
</script>

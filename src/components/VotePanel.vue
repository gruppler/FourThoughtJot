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

    <vote-breakdown :entry="entry" :summary="summary" :voters="voters" :values="values" />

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

    <confirm-stake
      :model-value="confirming"
      :title="t('Cast this vote?')"
      :action="t('Vote')"
      :color="colors.color"
      :text-color="colors.textColor"
      @update:model-value="setConfirming"
      @confirm="confirmed"
    >
      <div data-test="confirm-vote-values" class="text-body2">
        <span v-if="!isQuestion">{{ t("Verity") }} {{ Math.round(values.verity * 100) }}% · </span>{{ t("Valence") }}
        {{ values.valence > 0 ? "+" : "" }}{{ values.valence.toFixed(2) }}
      </div>
    </confirm-stake>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";
import { useThreadStore } from "stores/thread";
import ThoughtSliders from "components/ThoughtSliders.vue";
import VoteBreakdown from "components/VoteBreakdown.vue";
import ConfirmStake from "components/ConfirmStake.vue";
import { useSettingsStore } from "stores/settings";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { holdUpdate } from "src/services/app-update.js";
import { typeColor } from "src/utils/type-color.js";

const DEFAULT = Object.freeze({ verity: 0.5, valence: 0 });
const isScore = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * Voting on one thought of the open thread, with who voted what beside the
 * original scores (VoteBreakdown). The sliders start from my vote,
 * else the aggregate, else the original scores, else the defaults, and follow
 * that until the user moves one. A missing vote summary is loaded on mount.
 * Voting needs stake access; questions vote with verity 0.5. The panel takes
 * the thought's type colour, whatever type the composer has selected.
 */
export default defineComponent({
  name: "VotePanel",
  components: { ThoughtSliders, VoteBreakdown, ConfirmStake },
  props: {
    entryId: { type: [String, Number], required: true },
  },
  setup(props) {
    const { t } = useI18n();
    const session = useSessionStore();
    const thread = useThreadStore();

    const id = computed(() => String(props.entryId));
    const entry = computed(() => thread.entryOf(id.value));
    const summary = computed(() => thread.votes[id.value]);
    const voters = computed(() => thread.voters[id.value] ?? null);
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

    // Scores set but not cast would be lost to a reload for a new version.
    // Once cast, they are the scores it starts from.
    const hold = Symbol("vote");
    const unsaved = computed(() => values.value.verity !== start.value.verity || values.value.valence !== start.value.valence);
    watch(unsaved, (on) => holdUpdate(hold, on));
    onBeforeUnmount(() => holdUpdate(hold, false));

    const set = (patch) => {
      edited.value = { ...values.value, ...patch };
    };

    const castNow = () => thread.castVote(props.entryId, values.value.verity, values.value.valence);
    // A vote asks first, unless the speaker turned that off.
    const settings = useSettingsStore();
    const { open: confirming, setOpen: setConfirming } = useRouteDialog(() => `confirm-vote-${id.value}`);
    const cast = () => (settings.confirmStakes ? setConfirming(true) : castNow());
    async function confirmed() {
      await setConfirming(false);
      return castNow();
    }

    if (!summary.value) thread.loadVotes(entry.value?.id ?? props.entryId);

    return { t, session, entry, summary, voters, isQuestion, colors, values, set, cast, confirming, setConfirming, confirmed };
  },
});
</script>

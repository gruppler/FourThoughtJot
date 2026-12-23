<template>
  <div class="reading-proposal" data-test="reading-proposal" role="group" :aria-label="heading">
    <div class="text-caption text-grey-7">{{ heading }}</div>
    <div class="row items-baseline reading-proposal__value jot-selectable">
      <span class="text-body1">{{ name }}</span>
      <span data-test="reading-proposal-value" class="text-h6">{{ shown }}</span>
    </div>
    <div v-if="proposal.reasoning" class="reading-proposal__note jot-selectable">{{ proposal.reasoning }}</div>
    <div v-if="late" data-test="reading-proposal-late" class="text-caption text-grey-7">{{ t("health.recordedToday") }}</div>
    <div v-if="failure" data-test="proposal-error" class="text-negative text-caption jot-selectable" role="alert">{{ failure }}</div>
    <div class="row items-center justify-end no-wrap q-gutter-x-sm">
      <q-btn data-test="proposal-discard" class="jot-h44" flat no-caps :label="t('Not now')" :disable="busy" @click="nurse.discardProposal(proposal.id)" />
      <q-btn
        data-test="proposal-stake"
        class="jot-action jot-h44"
        unelevated
        no-caps
        color="primary"
        text-color="on-primary"
        :label="t('Stake')"
        :loading="busy"
        @click="nurse.stakeProposal(proposal.id)"
      />
    </div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useNurseStore } from "../stores/nurse.js";
import { dayOf, numeric, when } from "../rules.js";
import { innerName, nameOf, useWords } from "../words.js";

/** A reading the Nurse proposes, waiting for the person: what, how much, and why. It is dated when it is approved. */
export default defineComponent({
  name: "ReadingProposal",
  props: {
    proposal: { type: Object, required: true },
  },
  setup(props) {
    const { t, amount } = useWords();
    const nurse = useNurseStore();
    const tags = computed(() => {
      try {
        const list = JSON.parse(props.proposal.tag);
        return Array.isArray(list) ? list : [props.proposal.tag];
      } catch {
        return [props.proposal.tag];
      }
    });
    const name = computed(() => tags.value.map((tag, i) => (i ? innerName(tag) : nameOf(tag))).join(t("health.and")));
    const shown = computed(() => {
      const value = numeric(props.proposal.value);
      const { unit } = props.proposal.definition ?? {};
      return value === null ? String(props.proposal.value ?? "") : amount(value, unit);
    });
    const heading = computed(() => t(props.proposal.type === "question" ? "health.nurseAsks" : "health.nurseReading"));
    const late = computed(() => {
      const made = when(props.proposal.created_at);
      return !Number.isNaN(made) && dayOf(made) !== dayOf(Date.now());
    });
    const busy = computed(() => Boolean(nurse.deciding[props.proposal.id]));
    const failure = computed(() => nurse.proposalErrors[props.proposal.id] ?? "");
    return { t, nurse, name, shown, heading, late, busy, failure };
  },
});
</script>

<style scoped>
.reading-proposal {
  padding: 10px 12px;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-left: 4px solid var(--jot-chart);
  border-radius: 8px;
  background: var(--jot-surface-tint);
}
.reading-proposal__value {
  gap: 10px;
}
.reading-proposal__note {
  overflow-wrap: anywhere;
}
</style>

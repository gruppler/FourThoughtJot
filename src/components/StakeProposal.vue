<template>
  <div
    ref="root"
    class="stake-proposal"
    data-test="proposal"
    :style="{ borderLeftColor: edge }"
    role="group"
    :aria-label="heading"
  >
    <div class="row items-center no-wrap q-gutter-x-sm">
      <q-icon :name="icons[current.type] || icons.category" :class="`text-${colors.ink}`" size="18px" />
      <div class="col text-caption text-grey-7 ellipsis" data-test="proposal-heading">{{ heading }}</div>
    </div>
    <div v-if="privateOnly" data-test="proposal-private" class="row items-center no-wrap q-gutter-x-xs text-caption text-grey-7">
      <q-icon :name="icons.private" size="14px" />
      <span>{{ t("proposalPrivateContext", { name: irisName }) }}</span>
    </div>

    <div v-if="parentProposal" data-test="proposal-replies-to-proposal" class="stake-proposal__link text-caption">
      {{ t("Replies to your proposal") }}: “{{ parentProposal.thought }}”
    </div>
    <div v-else-if="parentId" data-test="proposal-replies-to" class="stake-proposal__links column no-wrap">
      <div class="text-caption text-grey-7">{{ t("Replies to") }}</div>
      <thought-reference :id="parentId" :entry="entryOf(parentId)" :loading="entryOf(parentId) === undefined" data-test="proposal-parent" @open="open(parentId)" />
    </div>

    <div v-if="!editing" class="stake-proposal__text jot-selectable" data-test="proposal-thought">{{ current.thought }}</div>

    <div v-if="referenceIds.length || referencedProposals.length || (editing && removed)" data-test="proposal-references" class="stake-proposal__links column no-wrap">
      <div class="text-caption text-grey-7">{{ t("Refers to") }}</div>
      <thought-reference
        v-for="id in referenceIds"
        :id="id"
        :key="id"
        :entry="entryOf(id)"
        :loading="entryOf(id) === undefined"
        data-test="proposal-reference"
        @open="open(id)"
      >
        <template v-if="removable" #actions>
          <q-btn
            data-test="proposal-reference-remove"
            class="thought-strip__action"
            flat
            size="sm"
            :icon="icons.close"
            :aria-label="t('Remove reference')"
            :disable="busy"
            @click.stop="removeReference(id)"
            @keydown.enter.stop
            @keydown.space.stop
          >
            <q-tooltip>{{ t("Remove reference") }}</q-tooltip>
          </q-btn>
        </template>
      </thought-reference>
      <div v-for="other in referencedProposals" :key="other.id" data-test="proposal-reference-proposal" class="stake-proposal__link text-caption row items-center no-wrap">
        <div class="col">{{ t("Your proposal") }}: “{{ other.thought }}”</div>
        <q-btn
          v-if="removable"
          data-test="proposal-reference-remove"
          class="stake-proposal__remove"
          flat
          size="sm"
          :icon="icons.close"
          :aria-label="t('Remove reference')"
          :disable="busy"
          @click="removeReference(`proposal:${other.id}`)"
        >
          <q-tooltip>{{ t("Remove reference") }}</q-tooltip>
        </q-btn>
      </div>
      <q-btn
        v-if="removable && removed"
        data-test="proposal-references-restore"
        class="self-start"
        flat
        no-caps
        :label="t('restoreReferences', { count: removed }, removed)"
        :disable="busy"
        @click="set({ references: proposal.references })"
      />
    </div>

    <template v-if="!editing">
      <div class="row items-center no-wrap q-gutter-x-md stake-proposal__meters">
        <score-meter
          v-for="score in scores"
          :key="score.name"
          :data-test="`proposal-${score.name}`"
          :icon="score.icon"
          :tip="score.tip"
          :fill="score.fill"
          :striped="score.striped"
          :color="colors.color"
        />
      </div>
    </template>

    <div v-else class="jot-stack stake-proposal__editor q-mt-xs" data-test="proposal-editor">
      <type-picker v-if="!proposal.queued" data-test="proposal-type" :model-value="current.type" @update:model-value="(type) => set({ type })" />
      <domain-tier-picker
        v-if="!proposal.queued"
        data-test="proposal-domain-tier"
        :domain="current.domain"
        :tier="current.tier"
        :type="current.type"
        :tier-limit="tierLimit"
        @update:domain="(domain) => set({ domain })"
        @update:tier="(tier) => set({ tier })"
      />
      <q-input
        data-test="proposal-input"
        :model-value="current.thought"
        type="textarea"
        autogrow
        outlined
        dense
        :color="colors.ink"
        :aria-label="t('Thought')"
        @update:model-value="(thought) => set({ thought })"
      />
      <thought-sliders
        :verity="current.verity"
        :valence="current.valence"
        :disable-verity="current.type === 'question'"
        :type="current.type"
        @update:verity="(verity) => set({ verity })"
        @update:valence="(valence) => set({ valence })"
      />
    </div>

    <div v-if="waitsFor" data-test="proposal-waits" class="text-caption text-grey-7 q-mt-xs">
      {{ t("Stake the proposal it replies to first") }}
    </div>

    <div v-if="proposal.unverified" data-test="proposal-unverified" class="text-caption text-grey-7 q-mt-xs">
      {{ t("An earlier try to stake this may have worked. Check your thoughts before proposing it again.") }}
    </div>

    <div v-if="failure" data-test="proposal-error" class="text-negative text-caption q-mt-xs jot-selectable" role="alert">
      {{ failure }}
    </div>

    <div class="row items-center justify-end no-wrap q-gutter-x-sm q-mt-sm">
      <q-btn
        v-if="!proposal.queued || features.setAside"
        data-test="proposal-discard"
        flat
        no-caps
        :label="features.setAside ? t('Not now') : t('Discard')"
        :disable="busy"
        @click="chat.discardProposal(proposal.id)"
      />
      <q-btn
        data-test="proposal-edit"
        flat
        no-caps
        :label="editing ? t('Done') : t('Edit')"
        :disable="busy || proposal.unverified"
        @click="editing = !editing"
      />
      <q-btn
        data-test="proposal-stake"
        class="jot-action"
        unelevated
        no-caps
        :color="colors.color"
        :text-color="colors.textColor"
        :label="t('Stake')"
        :loading="busy"
        :disable="!stakeable"
        @click="stake"
      />
    </div>
  </div>
</template>

<script>
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useConversation } from "src/composables/conversation.js";
import { linkedProposal, QUEUE_EDITABLE } from "stores/chat";
import { useRhizome } from "src/services/rhizome/index.js";
import { carryReferences, sameValue } from "src/utils/proposal-references.js";
import { ALLOWED_TYPES } from "src/constants/fourthought.js";
import { TYPE_HEX, typeColor } from "src/utils/type-color.js";
import ICONS from "src/icons.js";
import { resizeFrom } from "src/utils/height-transition.js";
import ScoreMeter from "components/ScoreMeter.vue";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ThoughtReference from "components/ThoughtReference.vue";
import TypePicker from "components/TypePicker.vue";
import DomainTierPicker, { tierAllowed } from "components/DomainTierPicker.vue";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);
const EDITABLE = ["thought", "type", "domain", "tier", "verity", "valence", "references"];
const percent = (fraction) => `${Math.round(fraction * 1000) / 10}%`;
const number = (value, fallback) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/**
 * A stake Iris proposed in chat, waiting for the speaker: who it would be
 * staked as, its type, text and scores, and the thoughts it replies to and
 * refers to (as reference strips, or the proposal it names). Edit changes the
 * type, domain, tier, text and scores before staking, a reply's tier held to
 * its parent's, and takes away references where the node allows it; Stake saves it through the node,
 * Discard drops it (the chat offers to undo that for a while). A reply
 * to another proposal waits until that one is staked. Nothing is saved until
 * Stake. One from the node's review queue (`queued`) changes only in its text
 * and scores, and is discarded only with the rest of the queue.
 */
export default defineComponent({
  name: "StakeProposal",
  components: { ScoreMeter, ThoughtSliders, ThoughtReference, TypePicker, DomainTierPicker },
  props: {
    proposal: { type: Object, required: true },
  },
  setup(props) {
    const { t } = useI18n();
    const { chat, name: irisName, features } = useConversation();
    // Kept in this browser until it is staked or discarded, so a refresh does not lose it.
    const kept = chat.keptEdits(props.proposal.id);
    const editing = ref(kept?.editing ?? false);
    const root = ref(null);
    // Opening or closing the editor eases the proposal to its new height: measured before the
    // swap renders, then animated from there once it has.
    watch(editing, () => {
      const el = root.value;
      const from = el.offsetHeight;
      nextTick(() => resizeFrom(el, from));
    }, { flush: "pre" });
    // Those the node keeps (made in another browser) when this one kept none.
    const edits = ref(kept?.edits ?? { ...(props.proposal.speaker_edits ?? {}) });
    // Kept from before its references changed, a choice among them no longer fits.
    if (edits.value.references?.some((ref) => !(props.proposal.references ?? []).includes(ref))) {
      const { references: _stale, ...others } = edits.value;
      edits.value = others;
    }
    watch([edits, editing], ([now, open]) => chat.keepEdits(props.proposal.id, now, open));
    // Iris revised it: an edit to a field she changed to something else gives way to hers.
    watch(() => props.proposal, (now, was) => {
      const left = Object.fromEntries(Object.entries(edits.value).filter(([field, value]) =>
        [was[field], value].some((known) => sameValue(now[field], known)) || sameValue((now.speaker_edits ?? {})[field], value)));
      // Another proposal it refers to was staked or went: the references kept follow.
      if (edits.value.references && !left.references) {
        const references = carryReferences(was.references, now.references ?? [], edits.value.references);
        if (references) left.references = references;
      }
      if (!sameValue(Object.entries(left), Object.entries(edits.value))) edits.value = left;
    });

    const editable = props.proposal.queued ? [...QUEUE_EDITABLE, "references"] : EDITABLE;
    const editsReferences = computed(() => chat.canEditReferences(props.proposal));
    const current = computed(() => ({
      thought: props.proposal.thought ?? "",
      type: props.proposal.type,
      domain: props.proposal.domain,
      // Made after private reads it starts private; a reply starts at the tier of the
      // thought it replies to. A tier chosen here wins.
      tier: props.proposal.queued ? props.proposal.tier : privateOnly.value ? "private" : tierLimit.value ?? props.proposal.tier,
      verity: number(props.proposal.verity, 0.5),
      valence: number(props.proposal.valence, 0),
      ...edits.value,
    }));
    const references = computed(() => (editsReferences.value && edits.value.references) || (props.proposal.references ?? []));
    const set = (patch) => {
      edits.value = { ...edits.value, ...patch };
    };
    const colors = computed(() => typeColor(current.value.type));
    const edge = computed(() => TYPE_HEX[current.value.type] ?? "rgba(127, 127, 127, 0.5)");
    const busy = computed(() => Boolean(chat.deciding[props.proposal.id]));
    const failure = computed(() => chat.proposalErrors[props.proposal.id] ?? "");

    const label = (value) => (value ? t(capitalize(String(value))) : "");
    const heading = computed(() =>
      [
        props.proposal.author === "speaker" ? t("irisProposesAsYou", { name: irisName.value }) : t("irisProposes", { name: irisName.value }),
        label(current.value.type),
        label(current.value.domain),
        label(current.value.tier),
      ]
        .filter(Boolean)
        .join(" · ")
    );

    // What it replies to and refers to: a thought on the ledger, or another proposal still waiting.
    const router = useRouter();
    const open = (id) => router.push(`/t/${encodeURIComponent(id)}`);
    const waitingProposal = (id) => (id ? chat.proposals.find((p) => p.id === id) ?? null : null);
    const parentProposal = computed(() => waitingProposal(linkedProposal(props.proposal.reply_to)));
    const parentId = computed(() => {
      const to = props.proposal.reply_to;
      return to == null || linkedProposal(to) ? null : String(to);
    });
    // A reference to the thought it replies to shows once, as its parent.
    const referenceIds = computed(() =>
      [...new Set(references.value.filter((ref) => !linkedProposal(ref)).map(String))].filter((id) => id !== parentId.value)
    );
    const referencedProposals = computed(() =>
      references.value.map((ref) => waitingProposal(linkedProposal(ref))).filter(Boolean)
    );
    // While it is edited, references can be taken away, and those taken put back.
    const removable = computed(() => editing.value && editsReferences.value);
    const removed = computed(() => (props.proposal.references ?? []).length - references.value.length);
    const removeReference = (id) => set({ references: references.value.filter((ref) => String(ref) !== String(id)) });
    const waitsFor = computed(() => parentProposal.value);

    // The thoughts it links to, read once each so their words show (`null`: unavailable).
    const read = ref({});
    watch(
      () => [parentId.value, ...referenceIds.value].filter(Boolean),
      (ids) => {
        for (const id of ids) {
          if (id in read.value) continue;
          read.value = { ...read.value, [id]: undefined };
          useRhizome()
            .reference(id)
            .then(
              ({ entry }) => (read.value = { ...read.value, [id]: entry ?? null }),
              () => (read.value = { ...read.value, [id]: null })
            );
        }
      },
      { immediate: true }
    );
    const entryOf = (id) => read.value[id];
    // Proposed after Iris read private thoughts: it starts private, and the node keeps it
    // private unless the speaker chooses its tier, which is always sent for it.
    const privateOnly = computed(() => Boolean(props.proposal.private_context));
    // A reply is no more visible than its parent: the waiting proposal's tier, or the thought's.
    const tierLimit = computed(() => parentProposal.value?.tier ?? (parentId.value ? entryOf(parentId.value)?.tier : null) ?? null);
    // Immediate, so a tier kept from an earlier visit is pulled back too.
    watch(
      tierLimit,
      (limit) => {
        if (limit && !props.proposal.queued && !tierAllowed(current.value.tier, limit)) set({ tier: limit });
      },
      { immediate: true }
    );

    const scores = computed(() => {
      const { type, verity, valence } = current.value;
      const signed = `${valence > 0 ? "+" : ""}${valence.toFixed(2)}`;
      return [
        {
          name: "verity",
          icon: ICONS.verity,
          tip: type === "question" ? t("Questions have no verity") : t("verityTip", { value: `${Math.round(verity * 100)}%` }),
          fill: percent(type === "question" ? 0 : verity),
          striped: type === "question",
        },
        { name: "valence", icon: ICONS.valence, tip: t("valenceTip", { value: signed }), fill: percent((valence + 1) / 2) },
      ];
    });

    const stakeable = computed(() => Boolean(current.value.thought.trim()) && !waitsFor.value && !props.proposal.unverified);

    // Only the fields that differ from the proposal go to the node (a reply's tier taken from its parent too),
    // or from an edit the node keeps to it, which would otherwise stand.
    async function stake() {
      // One it referred to may be discarded, on offer to undo: that is final now, and its links go.
      await chat.settleDiscard();
      await nextTick();
      const shown = { ...current.value, references: references.value };
      const noted = props.proposal.speaker_edits ?? {};
      const differs = (field) => !sameValue(shown[field], props.proposal[field]) || (field in noted && !sameValue(shown[field], noted[field]));
      const changed = Object.fromEntries(
        editable.filter((field) =>
          field === "references"
            ? editsReferences.value && field in edits.value && differs(field)
            : (field in edits.value || field === "tier") && (differs(field) || (field === "tier" && privateOnly.value))
        ).map((field) => [
          field,
          field === "thought" ? shown.thought.trim() : shown[field],
        ])
      );
      return chat.stakeProposal(props.proposal.id, Object.keys(changed).length ? changed : undefined);
    }
    // Stake all stakes this one as shown here, with its edits; never one left without words.
    const unregister = chat.registerStaker(props.proposal.id, () => (stakeable.value ? stake() : null));
    onBeforeUnmount(unregister);

    return {
      t,
      irisName,
      features,
      icons: ICONS,
      chat,
      editing,
      root,
      current,
      set,
      colors,
      edge,
      busy,
      failure,
      heading,
      scores,
      stake,
      open,
      parentProposal,
      parentId,
      referenceIds,
      referencedProposals,
      removable,
      removed,
      removeReference,
      waitsFor,
      stakeable,
      tierLimit,
      privateOnly,
      entryOf,
    };
  },
});
</script>

<style scoped>
.stake-proposal {
  padding: 10px 12px;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-left: 4px solid;
  border-radius: 8px;
  background: var(--jot-surface-tint);
}
.stake-proposal__text {
  margin-top: 4px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.stake-proposal__links {
  gap: 4px;
  margin-top: 6px;
}
.stake-proposal__link {
  margin-top: 4px;
  color: var(--card-ink, inherit);
  overflow-wrap: anywhere;
}
.stake-proposal__remove {
  min-width: 40px;
}
.stake-proposal__editor {
  gap: 10px;
}
.stake-proposal__meters {
  margin-top: 8px;
  max-width: 360px;
}
</style>

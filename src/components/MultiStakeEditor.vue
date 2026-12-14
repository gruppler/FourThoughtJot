<template>
  <div class="multi-stake-editor column no-wrap q-gutter-md">
    <q-input
      v-model="composer.distillText"
      data-test="distill-input"
      type="textarea"
      :label="t('Text to distill')"
      :hint="t('Paste text to split into separate thoughts.')"
      autogrow
      outlined
      :color="colors.ink"
    />
    <div class="row q-gutter-sm">
      <q-btn
        data-test="distill"
        class="jot-action"
        :color="colors.ink"
        outline
        no-caps
        :label="t('Distill')"
        :loading="composer.distilling"
        :disable="!composer.distillText.trim()"
        @click="composer.distill(composer.distillText)"
      />
      <q-btn
        data-test="add-row"
        class="jot-action"
        flat
        no-caps
        icon="add"
        :label="t('Add thought')"
        @click="composer.addRow()"
      />
    </div>

    <transition-group
      tag="div"
      class="multi-stake-editor__rows column no-wrap"
      :css="false"
      @enter="growIn"
      @leave="foldAway"
    >
      <div v-for="row in composer.multi" :key="row.key" data-test="row" class="multi-stake-editor__row column no-wrap">
        <div class="row items-start no-wrap q-gutter-sm">
          <q-select
            :model-value="row.type"
            :options="typeOptions"
            :aria-label="t('Type')"
            emit-value
            map-options
            dense
            outlined
            @update:model-value="(type) => composer.updateRow(row.key, { type })"
          />
          <q-input
            data-test="row-thought"
            class="col"
            :model-value="row.thought"
            :error="Boolean(row.error)"
            :error-message="row.error"
            :readonly="composer.staking"
            autogrow
            dense
            outlined
            @update:model-value="(thought) => composer.updateRow(row.key, { thought })"
          />
          <q-btn
            data-test="remove-row"
            flat
            round
            icon="delete"
            :aria-label="t('Remove')"
            :disable="confirming === row.key"
            @click="remove(row)"
          />
        </div>
        <div
          v-if="confirming === row.key"
          data-test="confirm-remove"
          class="multi-stake-editor__confirm row items-center no-wrap"
          role="alert"
        >
          <span class="col text-body2">{{ t("Remove this thought?") }}</span>
          <q-btn data-test="confirm-remove-yes" flat dense no-caps color="negative" :label="t('Remove')" @click="removeNow(row.key)" />
          <q-btn data-test="confirm-remove-no" flat dense no-caps :label="t('Keep')" @click="confirming = null" />
        </div>
        <thought-sliders
          :verity="row.verity"
          :valence="row.valence"
          :disable-verity="row.type === 'question'"
          :type="row.type"
          @update:verity="(verity) => composer.updateRow(row.key, { verity })"
          @update:valence="(valence) => composer.updateRow(row.key, { valence })"
        />
      </div>
    </transition-group>

    <!-- Fills what the rows leave, and always keeps a gap above the footer. -->
    <div class="multi-stake-editor__spacer" />
    <div class="multi-stake-editor__actions row items-center no-wrap">
      <composer-reset />
      <q-space />
      <q-btn
        data-test="stake-all"
        class="jot-action"
        unelevated
        no-caps
        :color="colors.color"
        :text-color="colors.textColor"
        :label="t('Stake all')"
        :loading="composer.staking"
        :disable="!ready"
        @click="stakeAll"
      />
    </div>
  </div>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { ALLOWED_TYPES } from "src/constants/fourthought.js";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ComposerReset from "components/ComposerReset.vue";
import { typeColor } from "src/utils/type-color.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

const ROW_MS = 220;
const EASE = "cubic-bezier(0.25, 0.8, 0.5, 1)";
const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// A row opens from nothing to its height, or folds back to nothing, so the
// rows below slide rather than jump. Without Web Animations (or with reduced
// motion) it simply appears or goes.
function animateHeight(el, from, to, done) {
  if (typeof el.animate !== "function" || reducedMotion()) return done();
  el.style.overflow = "hidden";
  const animation = el.animate(
    [
      { height: `${from}px`, opacity: from ? 1 : 0 },
      { height: `${to}px`, opacity: to ? 1 : 0 },
    ],
    { duration: ROW_MS, easing: EASE }
  );
  animation.onfinish = animation.oncancel = () => {
    el.style.overflow = "";
    done();
  };
}
const growIn = (el, done) => animateHeight(el, 0, el.scrollHeight, done);
const foldAway = (el, done) => animateHeight(el, el.offsetHeight, 0, done);

/**
 * Distills pasted text into rows, lets each row be edited, and stakes them in
 * order. Emits `done({ staked, queued, failed })` after a stake run; rows
 * that failed on the network went to the outbox and count in `queued`. Each
 * row's sliders take its own type's colour; the actions take the draft's.
 * Reset sits beside Stake all. The pasted text lives in the composer store, so
 * switching modes keeps it.
 */
export default defineComponent({
  name: "MultiStakeEditor",
  __test__: { growIn, foldAway },
  components: { ThoughtSliders, ComposerReset },
  props: {
    disable: { type: Boolean, default: false },
  },
  emits: ["done"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const composer = useComposerStore();
    const colors = computed(() => typeColor(composer.draft.type));

    const typeOptions = computed(() =>
      ALLOWED_TYPES.map((value) => ({ value, label: t(capitalize(value)) }))
    );
    const ready = computed(
      () =>
        !props.disable &&
        composer.multi.length > 0 &&
        composer.multi.every((row) => row.thought.trim())
    );

    async function stakeAll() {
      try {
        emit("done", await composer.stakeMulti());
      } catch {}
    }

    // A row with text asks before it goes; an empty one goes at once.
    const confirming = ref(null);
    function removeNow(key) {
      confirming.value = null;
      composer.removeRow(key);
    }
    function remove(row) {
      if (row.thought.trim()) confirming.value = row.key;
      else removeNow(row.key);
    }

    return { t, composer, colors, typeOptions, ready, stakeAll, confirming, remove, removeNow, growIn, foldAway };
  },
});
</script>

<style scoped>
.multi-stake-editor__actions {
  gap: 8px;
}
/* Each row carries its own space below, so a folding row takes it along; the
   list gives back the last row's, which the column's gap already provides. */
.multi-stake-editor__rows {
  margin-bottom: -16px;
}
.multi-stake-editor__row {
  gap: 4px;
  padding-bottom: 16px;
}
.multi-stake-editor__spacer {
  flex: 1 0 0;
}
.multi-stake-editor__confirm {
  gap: 8px;
  padding: 4px 8px 4px 12px;
  border-radius: 4px;
  background: rgba(193, 0, 21, 0.08);
}
</style>

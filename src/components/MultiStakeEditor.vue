<template>
  <div class="column q-gutter-md">
    <q-input
      v-model="text"
      data-test="distill-input"
      type="textarea"
      :label="t('Text to distill')"
      :hint="t('Paste text to split into separate thoughts.')"
      autogrow
      outlined
      :color="colors.color"
    />
    <div class="row q-gutter-sm">
      <q-btn
        data-test="distill"
        class="jot-action"
        :color="colors.color"
        outline
        no-caps
        :label="t('Distill')"
        :loading="composer.distilling"
        :disable="!text.trim()"
        @click="composer.distill(text)"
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

    <div v-for="row in composer.multi" :key="row.key" data-test="row" class="column q-gutter-xs">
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
          @click="composer.removeRow(row.key)"
        />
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
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { ALLOWED_TYPES } from "src/constants/fourthought.js";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ComposerReset from "components/ComposerReset.vue";
import { typeColor } from "src/utils/type-color.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * Distills pasted text into rows, lets each row be edited, and stakes them in
 * order. Emits `done({ staked, queued, failed })` after a stake run; rows
 * that failed on the network went to the outbox and count in `queued`. Each
 * row's sliders take its own type's colour; the actions take the draft's.
 * Reset sits beside Stake all; leaving multi mode empties the pasted text.
 */
export default defineComponent({
  name: "MultiStakeEditor",
  components: { ThoughtSliders, ComposerReset },
  props: {
    disable: { type: Boolean, default: false },
  },
  emits: ["done"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const composer = useComposerStore();
    const text = ref("");
    watch(
      () => composer.mode,
      (mode) => {
        if (mode === "single") text.value = "";
      }
    );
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

    return { t, composer, text, colors, typeOptions, ready, stakeAll };
  },
});
</script>

<style scoped>
.multi-stake-editor__actions {
  gap: 8px;
}
</style>

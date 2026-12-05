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
    />
    <div class="row q-gutter-sm">
      <q-btn
        data-test="distill"
        color="primary"
        outline
        :label="t('Distill')"
        :loading="composer.distilling"
        :disable="!text.trim()"
        @click="composer.distill(text)"
      />
      <q-btn data-test="add-row" flat icon="add" :label="t('Add thought')" @click="composer.addRow()" />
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
        @update:verity="(verity) => composer.updateRow(row.key, { verity })"
        @update:valence="(valence) => composer.updateRow(row.key, { valence })"
      />
    </div>

    <div>
      <q-btn
        data-test="stake-all"
        color="primary"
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

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * Distills pasted text into rows, lets each row be edited, and stakes them in
 * order. Emits `done({ staked, queued, failed })` after a stake run; rows
 * that failed on the network went to the outbox and count in `queued`.
 */
export default defineComponent({
  name: "MultiStakeEditor",
  components: { ThoughtSliders },
  props: {
    disable: { type: Boolean, default: false },
  },
  emits: ["done"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const composer = useComposerStore();
    const text = ref("");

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

    return { t, composer, text, typeOptions, ready, stakeAll };
  },
});
</script>

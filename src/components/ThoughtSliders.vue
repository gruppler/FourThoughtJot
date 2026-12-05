<template>
  <div class="thought-sliders column">
    <div class="text-caption">{{ t("Verity") }}</div>
    <q-slider
      data-test="verity"
      :model-value="verity"
      :min="0"
      :max="1"
      :step="0.01"
      snap
      label
      label-always
      switch-label-side
      :label-value="verityLabel"
      :color="color"
      :disable="disableVerity"
      :marker-labels="{ 0: t('False'), 1: t('True') }"
      @update:model-value="(value) => $emit('update:verity', value)"
      @contextmenu.prevent="resetVerity"
    />
    <div class="text-caption">{{ t("Valence") }}</div>
    <q-slider
      data-test="valence"
      :model-value="valence"
      :min="-1"
      :max="1"
      :step="0.01"
      centered
      snap
      label
      label-always
      switch-label-side
      :label-value="valenceLabel"
      :color="color"
      :marker-labels="{ '-1': t('Harmful'), 1: t('Aligned') }"
      @update:model-value="(value) => $emit('update:valence', value)"
      @contextmenu.prevent="$emit('update:valence', 0)"
    />
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";

// `labels.verity` and `labels.valence` hold seven labels each, spread evenly over the range.
const STEPS = 6;

/**
 * The verity and valence sliders. Right-clicking a slider resets it to its
 * default (verity 0.5, valence 0); a disabled verity slider stays put.
 */
export default defineComponent({
  name: "ThoughtSliders",
  props: {
    verity: { type: Number, required: true },
    valence: { type: Number, required: true },
    disableVerity: { type: Boolean, default: false },
    color: { type: String, default: "primary" },
  },
  emits: ["update:verity", "update:valence"],
  setup(props, { emit }) {
    const { t } = useI18n();

    const verityLabel = computed(() => t(`labels.verity.${Math.round(props.verity * STEPS)}`));
    const valenceLabel = computed(() =>
      t(`labels.valence.${Math.round(((props.valence + 1) / 2) * STEPS)}`)
    );

    function resetVerity() {
      if (!props.disableVerity) emit("update:verity", 0.5);
    }

    return { t, verityLabel, valenceLabel, resetVerity };
  },
});
</script>

<style lang="scss" scoped>
.thought-sliders :deep(.q-slider__marker-labels-container > div) {
  font-size: 0.75rem;
}
</style>

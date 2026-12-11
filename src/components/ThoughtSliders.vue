<template>
  <div class="thought-sliders column">
    <div
      v-for="slider in sliders"
      :key="slider.name"
      :data-test="`${slider.name}-block`"
      class="thought-slider"
      :class="{ 'thought-slider--disabled': slider.disable }"
    >
      <div class="row items-center justify-between no-wrap">
        <span class="thought-slider__name text-caption">{{ slider.title }}</span>
        <span
          :data-test="`${slider.name}-value`"
          class="thought-slider__pill"
          :class="[`bg-${colors.color}`, `text-${colors.textColor}`]"
          >{{ slider.label }}</span
        >
      </div>
      <q-slider
        :data-test="slider.name"
        :model-value="slider.value"
        :min="slider.min"
        :max="slider.max"
        :step="0.01"
        :centered="slider.min < 0"
        snap
        :color="colors.color"
        :disable="slider.disable"
        @update:model-value="(value) => $emit(`update:${slider.name}`, value)"
        @contextmenu.prevent="slider.reset"
      />
      <div class="thought-slider__ends row justify-between no-wrap text-caption" aria-hidden="true">
        <span>{{ slider.low }}</span>
        <span>{{ slider.high }}</span>
      </div>
    </div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { typeColor } from "src/utils/type-color.js";

// `labels.verity` and `labels.valence` hold seven labels each, spread evenly over the range.
const STEPS = 6;

// Valence as the thought cards show it, with a sign on zero too: "+0.00".
// A small negative value rounds to "-0.00", which reads as zero.
function signed(value) {
  const fixed = value.toFixed(2);
  if (fixed === "-0.00") return "+0.00";
  return value >= 0 ? `+${fixed}` : fixed;
}

/**
 * The verity and valence sliders in the colour of `type`. Each has its name
 * and current label and number ("Uncertain (50%)", "Neutral (+0.00)") above
 * the track and the ends of its range below it.
 * Right-clicking a slider resets it to its default (verity 0.5, valence 0);
 * a disabled verity slider stays put.
 */
export default defineComponent({
  name: "ThoughtSliders",
  props: {
    verity: { type: Number, required: true },
    valence: { type: Number, required: true },
    disableVerity: { type: Boolean, default: false },
    type: { type: String, default: "" },
  },
  emits: ["update:verity", "update:valence"],
  setup(props, { emit }) {
    const { t } = useI18n();

    const colors = computed(() => typeColor(props.type));

    function resetVerity() {
      if (!props.disableVerity) emit("update:verity", 0.5);
    }

    const sliders = computed(() => [
      {
        name: "verity",
        title: t("Verity"),
        value: props.verity,
        min: 0,
        max: 1,
        disable: props.disableVerity,
        label: `${t(`labels.verity.${Math.round(props.verity * STEPS)}`)} (${Math.round(props.verity * 100)}%)`,
        low: t("False"),
        high: t("True"),
        reset: resetVerity,
      },
      {
        name: "valence",
        title: t("Valence"),
        value: props.valence,
        min: -1,
        max: 1,
        disable: false,
        label: `${t(`labels.valence.${Math.round(((props.valence + 1) / 2) * STEPS)}`)} (${signed(props.valence)})`,
        low: t("Harmful"),
        high: t("Aligned"),
        reset: () => emit("update:valence", 0),
      },
    ]);

    return { colors, sliders };
  },
});
</script>

<style lang="scss" scoped>
.thought-sliders {
  gap: 16px;
}
.thought-slider--disabled {
  opacity: 0.45;
}
.thought-slider__pill {
  padding: 1px 10px;
  border-radius: 10px;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}
.thought-slider .q-slider {
  margin: 2px 0;
}
.thought-slider__ends {
  font-size: 0.72rem;
  opacity: 0.7;
  margin-top: -4px;
}
</style>

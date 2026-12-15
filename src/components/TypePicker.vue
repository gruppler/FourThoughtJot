<template>
  <q-btn-toggle
    data-test="type"
    class="jot-segmented"
    :model-value="modelValue"
    :options="typeOptions"
    :toggle-color="colors.color"
    :toggle-text-color="colors.textColor"
    padding="9px 4px"
    unelevated
    no-caps
    spread
    stack
    @update:model-value="(type) => $emit('update:modelValue', type)"
  />
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { ALLOWED_TYPES } from "src/constants/fourthought.js";
import { typeColor } from "src/utils/type-color.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/** The four thought types as a toggle, in the colour of the chosen one. */
export default defineComponent({
  name: "TypePicker",
  props: {
    modelValue: { type: String, required: true },
  },
  emits: ["update:modelValue"],
  setup(props) {
    const { t } = useI18n();
    const colors = computed(() => typeColor(props.modelValue));
    const typeOptions = computed(() =>
      ALLOWED_TYPES.map((value) => ({ value, label: t(capitalize(value)), icon: value }))
    );
    return { colors, typeOptions };
  },
});
</script>

<template>
  <q-dialog :model-value="modelValue" data-test="confirm-stake-dialog" @update:model-value="(open) => $emit('update:modelValue', open)">
    <q-card data-test="confirm-stake" class="confirm-stake__card">
      <q-card-section class="jot-stack">
        <div class="text-h6">{{ title }}</div>
        <slot />
        <q-checkbox v-model="quiet" data-test="confirm-stake-quiet" dense :color="color" :label="t(&quot;Don't ask again&quot;)" />
      </q-card-section>
      <q-card-actions align="right">
        <q-btn data-test="confirm-stake-cancel" flat no-caps :label="t('Cancel')" @click="$emit('update:modelValue', false)" />
        <q-btn
          data-test="confirm-stake-ok"
          unelevated
          no-caps
          :color="color"
          :text-color="textColor"
          :label="action"
          @click="confirm"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore } from "stores/settings";

/**
 * Asks before a direct stake or vote. "Don't ask again" turns the
 * `confirmStakes` setting off (it can be turned back on in Settings).
 * Emits `confirm` after closing; the default slot shows what is at stake.
 */
export default defineComponent({
  name: "ConfirmStake",
  props: {
    modelValue: { type: Boolean, default: false },
    title: { type: String, required: true },
    action: { type: String, required: true },
    color: { type: String, default: "primary" },
    textColor: { type: String, default: undefined },
  },
  emits: ["update:modelValue", "confirm"],
  setup(_props, { emit }) {
    const { t } = useI18n();
    const settings = useSettingsStore();
    const quiet = ref(false);
    watch(
      () => _props.modelValue,
      (open) => {
        if (open) quiet.value = false;
      }
    );

    function confirm() {
      if (quiet.value) settings.setConfirmStakes(false);
      emit("confirm");
    }

    return { t, quiet, confirm };
  },
});
</script>

<style scoped>
.confirm-stake__card {
  width: min(420px, 92vw);
}
</style>

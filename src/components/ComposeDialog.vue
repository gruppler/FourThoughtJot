<template>
  <q-dialog
    :model-value="modelValue"
    :maximized="$q.screen.lt.sm"
    no-route-dismiss
    @update:model-value="(value) => $emit('update:modelValue', value)"
    @hide="hidden"
  >
    <q-card data-test="compose-dialog" class="compose-dialog column no-wrap">
      <div class="compose-dialog__header row items-center no-wrap">
        <div class="text-subtitle1 text-weight-medium">{{ t("Compose") }}</div>
        <q-space />
        <q-btn
          data-test="compose-close"
          flat
          round
          dense
          :icon="icons.close"
          :aria-label="t('Close')"
          @click="$emit('update:modelValue', false)"
        />
      </div>
      <div class="compose-dialog__body">
        <thought-composer @staked="done" @queued="done" />
      </div>
    </q-card>
  </q-dialog>
</template>

<script>
import { defineComponent, onBeforeUnmount, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import ThoughtComposer from "components/ThoughtComposer.vue";
import ICONS from "src/icons.js";

/**
 * The composer in a dialog, about 480px wide and full-screen on phones. The
 * first stake or queue of a run closes it and emits `done` once; a multi run
 * can report several.
 * The composer store outlives the dialog, so closing it, or unmounting it,
 * restores single mode.
 */
export default defineComponent({
  name: "ComposeDialog",
  components: { ThoughtComposer },
  props: {
    modelValue: { type: Boolean, default: false },
  },
  emits: ["update:modelValue", "done"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const composer = useComposerStore();

    let leaving = false;
    watch(
      () => props.modelValue,
      (open) => {
        if (open) leaving = false;
      }
    );

    function done() {
      if (leaving) return;
      leaving = true;
      emit("update:modelValue", false);
      emit("done");
    }

    const single = () => {
      composer.mode = "single";
    };
    onBeforeUnmount(single);

    return { t, icons: ICONS, done, hidden: single };
  },
});
</script>

<style scoped>
.compose-dialog {
  width: 480px;
  max-width: 100%;
}
.compose-dialog__header {
  padding: 12px 12px 0 20px;
}
.compose-dialog__body {
  padding: 12px 20px 20px;
  overflow-y: auto;
}
</style>

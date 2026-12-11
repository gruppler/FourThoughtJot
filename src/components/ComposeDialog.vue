<template>
  <q-dialog
    :model-value="modelValue"
    :maximized="$q.screen.lt.sm"
    no-route-dismiss
    @update:model-value="toggled"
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
          @click="dismiss"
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
 * can report several. Closing it any other way (Close, Esc, the backdrop)
 * emits `dismissed`.
 * The composer store outlives the dialog, so closing it, or unmounting it,
 * restores single mode.
 */
export default defineComponent({
  name: "ComposeDialog",
  components: { ThoughtComposer },
  props: {
    modelValue: { type: Boolean, default: false },
  },
  emits: ["update:modelValue", "done", "dismissed"],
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

    function dismiss() {
      emit("update:modelValue", false);
      emit("dismissed");
    }

    const toggled = (value) => (value ? emit("update:modelValue", true) : dismiss());

    const single = () => {
      composer.mode = "single";
    };
    onBeforeUnmount(single);

    return { t, icons: ICONS, done, dismiss, toggled, hidden: single };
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
/* Quasar caps the card's height; the body takes what the header leaves and scrolls. */
.compose-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 12px 20px 20px;
  overflow-y: auto;
}
</style>

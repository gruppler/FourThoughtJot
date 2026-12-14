<template>
  <q-dialog
    :model-value="modelValue"
    :maximized="$q.screen.lt.sm"
    no-route-dismiss
    @update:model-value="toggled"
    @hide="hidden"
  >
    <q-card
      data-test="compose-dialog"
      class="compose-dialog column no-wrap"
      :style="$q.screen.lt.sm ? keyboardFit : undefined"
    >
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
import { defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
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

    // Where the browser lets an on-screen keyboard cover the page (iOS
    // Safari; Android resizes it, as index.html asks), the full-screen dialog
    // fits the part still visible, so its footer stays above the keyboard.
    const keyboardFit = ref(undefined);
    const viewport = globalThis.visualViewport;
    function fit() {
      const covered = viewport && globalThis.innerHeight - viewport.height > 1;
      keyboardFit.value = covered
        ? { height: `${viewport.height}px`, maxHeight: `${viewport.height}px`, transform: `translateY(${viewport.offsetTop}px)` }
        : undefined;
    }
    onMounted(() => {
      fit();
      viewport?.addEventListener("resize", fit);
      viewport?.addEventListener("scroll", fit);
    });
    onBeforeUnmount(() => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
    });

    const toggled = (value) => (value ? emit("update:modelValue", true) : dismiss());

    const single = () => {
      composer.mode = "single";
    };
    onBeforeUnmount(single);

    return { t, icons: ICONS, done, dismiss, toggled, hidden: single, keyboardFit };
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
  padding: 12px 20px 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
/* The composer fills the body, so on a full-screen dialog its footer sits at the screen's bottom. */
.compose-dialog__body > :deep(.thought-composer) {
  flex: 1 0 auto;
}
/* So does the multi editor inside it, keeping Reset and Stake all at the bottom too. */
.compose-dialog__body :deep(.multi-stake-editor) {
  flex: 1 0 auto;
}
/* Reset, Suggest and Stake stay in a footer while the form scrolls under it. */
.compose-dialog__body :deep(.thought-composer__actions),
.compose-dialog__body :deep(.multi-stake-editor__actions) {
  position: sticky;
  bottom: 0;
  z-index: 1;
  margin: auto -20px 0;
  padding: 12px 20px;
  background: #fff;
  border-top: 1px solid rgba(0, 0, 0, 0.12);
}
.body--dark .compose-dialog__body :deep(.thought-composer__actions),
.body--dark .compose-dialog__body :deep(.multi-stake-editor__actions) {
  background: var(--q-dark);
  border-top-color: rgba(255, 255, 255, 0.28);
}
</style>

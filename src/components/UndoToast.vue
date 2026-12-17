<template>
  <transition name="undo-toast">
    <div
      v-if="modelValue"
      v-bind="$attrs"
      class="undo-toast row items-center no-wrap"
      role="status"
      aria-live="polite"
      @mouseenter="pause"
      @mouseleave="resume"
      @focusin="pause"
      @focusout="resume"
    >
      <span class="col undo-toast__message text-body2">{{ message }}</span>
      <q-btn
        data-test="toast-undo"
        flat
        dense
        no-caps
        class="undo-toast__action"
        :icon="icons.undo"
        :label="t('Undo')"
        @click="undo"
      />
      <div class="undo-toast__timer" :style="{ animationDuration: `${duration}ms`, animationPlayState: paused ? 'paused' : 'running' }" />
    </div>
  </transition>
</template>

<script>
import { defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";

/**
 * A toast offering Undo for `duration` ms, its bar running out with the
 * time; pointing at it or focusing it pauses the time. `v-model` is the
 * offer: Undo emits `undo` and closes it, and so does the time running out
 * (without `undo`). A new offer starts the time again.
 */
export default defineComponent({
  name: "UndoToast",
  // Attributes (as `data-test`) go to the toast, not its transition.
  inheritAttrs: false,
  props: {
    modelValue: { type: Boolean, default: false },
    message: { type: String, required: true },
    duration: { type: Number, default: 10000 },
    // Changes for each new offer, so the time starts again.
    offer: { type: [String, Number, Object, Array], default: null },
  },
  emits: ["update:modelValue", "undo"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const paused = ref(false);
    let timer = null;
    let left = props.duration;
    let started = 0;

    const stop = () => {
      clearTimeout(timer);
      timer = null;
    };
    const run = () => {
      stop();
      started = Date.now();
      timer = setTimeout(() => emit("update:modelValue", false), left);
    };
    const start = () => {
      left = props.duration;
      paused.value = false;
      run();
    };
    function pause() {
      if (!timer || paused.value) return;
      left -= Date.now() - started;
      paused.value = true;
      stop();
    }
    function resume() {
      if (!paused.value || !props.modelValue) return;
      paused.value = false;
      run();
    }
    function undo() {
      stop();
      emit("undo");
      emit("update:modelValue", false);
    }

    watch(
      () => [props.modelValue, props.offer],
      ([open]) => (open ? start() : stop()),
      { immediate: true }
    );
    onBeforeUnmount(stop);

    return { t, icons: ICONS, paused, pause, resume, undo };
  },
});
</script>

<style scoped>
/*
 * Inverted from the page, opaque, and raised: it reads as a passing message, not part of the chat.
 * Its surfaces are the themes' own (#1d1d1d, #fff), so the other theme's ink keeps its contrast on them.
 */
.undo-toast {
  position: relative;
  overflow: hidden;
  gap: 8px;
  padding: 6px 6px 8px 16px;
  border-radius: 8px;
  color: #fff;
  background: #1d1d1d;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
}
.body--dark .undo-toast {
  color: rgba(0, 0, 0, 0.87);
  background: #fff;
}
.undo-toast__action {
  color: var(--jot-inverse-ink);
  font-weight: 600;
}
.undo-toast__timer {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: var(--jot-inverse-ink);
  transform-origin: left;
  animation-name: undo-toast-time;
  animation-timing-function: linear;
  animation-fill-mode: forwards;
}
@keyframes undo-toast-time {
  from {
    transform: scaleX(1);
  }
  to {
    transform: scaleX(0);
  }
}
.undo-toast-enter-active,
.undo-toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.undo-toast-enter-from,
.undo-toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
@media (prefers-reduced-motion: reduce) {
  .undo-toast-enter-active,
  .undo-toast-leave-active {
    transition: none;
  }
}
</style>

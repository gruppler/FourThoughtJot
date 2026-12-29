<template>
  <q-btn
    data-test="chat-record"
    class="jot-square44"
    round
    flat
    :color="recording ? 'negative' : open ? 'primary' : undefined"
    :icon="recording ? icons.stop : icons.record"
    :aria-label="label"
    :aria-expanded="String(open)"
    @click="record"
  >
    <q-tooltip>{{ label }}</q-tooltip>
  </q-btn>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";
import { canRecord } from "src/composables/recorder.js";

/**
 * The microphone inside a message box: starts and stops `recorder`
 * (`useRecorder`), whose panel is `open` or not. Emits `update:open`; the
 * panel can be closed, or make way for another, while it records on.
 */
export default defineComponent({
  name: "RecordButton",
  props: { recorder: { type: Object, required: true }, open: { type: Boolean, default: false } },
  emits: ["update:open"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const recording = computed(() => props.recorder.state.value === "recording");
    const label = computed(() => (recording.value ? t("Stop recording") : canRecord() ? t("Record what you say") : t("Dictate thoughts")));
    function record() {
      const { state, start, stop } = props.recorder;
      if (recording.value) {
        emit("update:open", true);
        stop();
      } else if (state.value === "idle") {
        emit("update:open", true);
        start();
      } else emit("update:open", !props.open);
    }
    return { icons: ICONS, recording, label, record };
  },
});
</script>

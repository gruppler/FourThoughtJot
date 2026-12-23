<template>
  <chat-panel :open="open" name="chat-recorder" :title="recorder.writing.value ? t('Dictation') : t('Recording')" @close="$emit('close')">
    <div v-if="recorder.problem.value" data-test="recorder-problem" class="text-caption text-negative" role="alert">{{ t(recorder.problem.value) }}</div>
    <template v-if="recorder.state.value === 'draft'">
      <div v-for="(problem, i) in documents.problems" :key="i" data-test="recorder-unsaved" class="text-caption text-negative" role="alert">{{ problem.message }}</div>
    </template>
    <template v-if="recorder.state.value !== 'idle'">
      <div class="text-caption text-grey-7" data-test="recorder-hint">{{ hint }}</div>
      <q-input
        v-if="recorder.words.value || recorder.state.value === 'draft'"
        data-test="recorder-words"
        :model-value="recorder.words.value"
        type="textarea"
        autogrow
        outlined
        dense
        :autofocus="recorder.writing.value"
        :readonly="recorder.state.value !== 'draft'"
        :aria-label="t('Transcript')"
        @update:model-value="recorder.edit"
      />
      <div class="row items-center justify-end no-wrap q-gutter-x-sm">
        <q-btn data-test="recorder-discard" flat no-caps :label="recorder.words.value ? t('Discard') : t('Cancel')" :disable="recorder.state.value === 'saving'" @click="recorder.discard" />
        <q-btn :data-test="next.test" class="jot-action" unelevated color="primary" text-color="on-primary" no-caps :label="t(next.label)" :loading="recorder.busy.value" :disable="recorder.state.value === 'draft' && !recorder.words.value.trim()" @click="next.act" />
      </div>
    </template>
  </chat-panel>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { useChatDocumentsStore } from "stores/chat-documents";
import ChatPanel from "components/ChatPanel.vue";

/** What a recording (`useRecorder`) has heard so far, what it needs, and its words until they are saved. */
export default defineComponent({
  name: "ChatRecorder",
  components: { ChatPanel },
  props: { open: { type: Boolean, default: false }, recorder: { type: Object, required: true } },
  emits: ["close"],
  setup(props) {
    const { t } = useI18n();
    const irisName = useIrisName();
    const hint = computed(() => {
      const { value: state } = props.recorder.state;
      if (state === "needs-pack") return t("recordingNeedsPack");
      if (props.recorder.writing.value) return t("dictationHint", { name: irisName.value });
      if (state === "draft") return t("recordingDraft");
      return t("recordingHint", { name: irisName.value });
    });
    const next = computed(() => {
      const { state, stop, install, keep } = props.recorder;
      if (state.value === "recording") return { test: "recorder-stop", label: "Stop", act: stop };
      if (state.value === "needs-pack") return { test: "recorder-install", label: "Download", act: install };
      return { test: "recorder-save", label: "Save", act: keep };
    });
    return { t, hint, next, documents: useChatDocumentsStore() };
  },
});
</script>

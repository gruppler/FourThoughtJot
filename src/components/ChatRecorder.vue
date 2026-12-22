<template>
  <q-slide-transition>
    <div v-if="recorder.state.value !== 'idle' || recorder.problem.value" data-test="chat-recorder" class="chat-recorder column no-wrap">
      <div v-if="recorder.problem.value" data-test="recorder-problem" class="text-caption text-negative" role="alert">{{ t(recorder.problem.value) }}</div>
      <template v-if="recorder.state.value !== 'idle'">
        <div class="text-caption text-grey-7" data-test="recorder-hint">{{ hint }}</div>
        <q-input
          v-if="recorder.words.value"
          data-test="recorder-words"
          :model-value="recorder.words.value"
          type="textarea"
          autogrow
          outlined
          dense
          input-style="max-height: 30vh"
          :readonly="recorder.state.value !== 'draft'"
          :aria-label="t('Transcript')"
          @update:model-value="recorder.edit"
        />
        <div v-if="recorder.state.value !== 'recording'" class="row items-center justify-end no-wrap q-gutter-x-sm">
          <q-btn data-test="recorder-discard" flat no-caps :label="recorder.state.value === 'draft' ? t('Discard') : t('Cancel')" :disable="recorder.state.value === 'saving'" @click="recorder.discard" />
          <q-btn
            v-if="recorder.state.value === 'needs-pack'"
            data-test="recorder-install"
            class="jot-action"
            unelevated
            no-caps
            :label="t('Download')"
            @click="recorder.install"
          />
          <q-btn v-else data-test="recorder-save" class="jot-action" unelevated no-caps :label="t('Save')" :loading="recorder.busy.value" @click="recorder.keep" />
        </div>
      </template>
      <div v-else class="row justify-end">
        <q-btn data-test="recorder-dismiss" flat dense no-caps :label="t('Close')" @click="recorder.discard" />
      </div>
    </div>
  </q-slide-transition>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";

/** What a recording (`useRecorder`) has heard so far, what it needs, and its words until they are saved. */
export default defineComponent({
  name: "ChatRecorder",
  props: { recorder: { type: Object, required: true } },
  setup(props) {
    const { t } = useI18n();
    const irisName = useIrisName();
    const hint = computed(() => {
      const { value: state } = props.recorder.state;
      if (state === "needs-pack") return t("recordingNeedsPack");
      if (state === "draft") return t("recordingDraft");
      return t("recordingHint", { name: irisName.value });
    });
    return { t, hint };
  },
});
</script>

<style scoped>
/* It floats over the chat, so it brings its own surface. */
.chat-recorder {
  gap: 6px;
  background: var(--jot-surface);
}
</style>

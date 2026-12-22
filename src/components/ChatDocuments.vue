<template>
  <q-slide-transition>
    <div v-if="open" data-test="chat-documents" class="chat-documents column no-wrap">
      <div class="row items-center no-wrap chat-documents__row">
        <div class="col text-subtitle2">{{ t("Documents") }}</div>
        <q-btn
          data-test="chat-document-add"
          class="jot-action"
          unelevated
          dense
          no-caps
          :icon="icons.attach"
          :label="t('Add')"
          :loading="store.adding"
          @click="picker.click()"
        />
        <q-btn data-test="chat-documents-close" class="jot-square44" flat :icon="icons.close" :aria-label="t('Close')" @click="$emit('update:open', false)" />
      </div>
      <input ref="picker" data-test="chat-document-picker" type="file" multiple hidden :accept="ACCEPT" @change="pick" />

      <div v-for="doc in store.documents" :key="doc.id" data-test="chat-document" class="row items-center no-wrap chat-documents__row">
        <q-icon :name="icons.document" size="20px" class="text-grey-7" />
        <div class="col ellipsis" :title="doc.name">{{ doc.name }}</div>
        <div class="text-caption text-grey-7">{{ humanStorageSize(doc.bytes) }}</div>
        <q-btn
          v-if="session.canStake && isTranscript(doc)"
          data-test="chat-document-review"
          flat
          dense
          no-caps
          :label="t('Review')"
          :disable="chat.running"
          @click="review(doc)"
        >
          <q-tooltip>{{ t("reviewTranscript", { name: irisName }) }}</q-tooltip>
        </q-btn>
        <q-btn
          data-test="chat-document-remove"
          flat
          round
          dense
          :icon="icons.close"
          :aria-label="t('removeDocument', { name: doc.name })"
          @click="store.remove(doc.id)"
        />
      </div>

      <div
        v-for="(problem, i) in store.problems"
        :key="i"
        data-test="chat-document-problem"
        class="text-caption jot-selectable"
        :class="problem.warning ? 'text-grey-7' : 'text-negative'"
        role="alert"
      >
        {{ problem.name ? `${problem.name}: ${problem.message}` : problem.message }}
      </div>
      <div class="text-caption text-grey-7">
        {{ t("documentsHint", { name: irisName }) }}
      </div>
    </div>
  </q-slide-transition>
</template>

<script>
import { defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { format } from "quasar";
import { useIrisName } from "src/composables/iris-name.js";
import { ACCEPT, isTranscript, useChatDocumentsStore } from "stores/chat-documents";
import { useChatStore } from "stores/chat";
import { useSessionStore } from "stores/session";
import ICONS from "src/icons.js";

/**
 * While `open`, the documents Iris can read in chat: each removable, more
 * added from the device, and a recording's transcript reviewed for thoughts
 * to propose.
 */
export default defineComponent({
  name: "ChatDocuments",
  props: { open: { type: Boolean, default: false } },
  emits: ["update:open"],
  setup(_props, { emit }) {
    const { t } = useI18n();
    const store = useChatDocumentsStore();
    const chat = useChatStore();
    const picker = ref(null);
    function pick(event) {
      const files = [...event.target.files];
      // The same file can be picked again, after it was removed.
      event.target.value = "";
      store.add(files);
    }
    function review(doc) {
      emit("update:open", false);
      chat.reviewRecording(doc);
    }
    return { t, icons: ICONS, irisName: useIrisName(), session: useSessionStore(), store, chat, picker, pick, review, ACCEPT, isTranscript, humanStorageSize: format.humanStorageSize };
  },
});
</script>

<style scoped>
/* It floats over the chat, so it brings its own surface. */
.chat-documents {
  gap: 6px;
  max-height: 50vh;
  overflow-y: auto;
  border-radius: 8px;
  background: var(--jot-surface);
}
.chat-documents__row {
  gap: 8px;
}
</style>

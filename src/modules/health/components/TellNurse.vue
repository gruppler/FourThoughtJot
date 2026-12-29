<template>
  <q-card flat bordered data-test="tell-nurse">
    <q-card-section class="jot-stack tell-nurse">
      <chat-recorder class="tell-nurse__recorder" :open="talking" :recorder="recorder" @close="talking = false" />
      <form class="row items-end no-wrap tell-nurse__row" @submit.prevent="send">
        <q-input
          ref="input"
          v-model="health.draft"
          data-test="tell-input"
          class="col tell-nurse__input"
          autogrow
          outlined
          :label="t('health.howAreYou')"
          :disable="sending"
          @keydown.enter.exact="enter"
        >
          <template v-if="canTalk" #append>
            <record-button v-model:open="talking" :recorder="recorder" :disable="talkBlocked" />
          </template>
        </q-input>
        <q-btn
          data-test="tell-send"
          class="jot-square44 tell-nurse__send"
          type="submit"
          round
          unelevated
          color="primary"
          text-color="on-primary"
          :icon="icons.send"
          :aria-label="t('health.tellNurse')"
          :loading="sending"
          :disable="!health.draft.trim() || nurse.running"
        >
          <q-tooltip>{{ t("health.tellNurse") }}</q-tooltip>
        </q-btn>
      </form>
      <div v-if="suggest" class="row tell-nurse__suggestions">
        <q-btn
          v-for="key in SUGGESTIONS"
          :key="key"
          data-test="suggestion"
          class="jot-h44"
          outline
          no-caps
          rounded
          :label="t(`health.${key}`)"
          @click="fill(t(`health.${key}Text`))"
        />
      </div>
      <div v-if="intro" data-test="intro" class="text-grey-7">{{ t("health.intro") }}</div>
      <div v-if="failed" data-test="tell-error" class="text-negative text-caption jot-selectable" role="alert">{{ failed }}</div>
      <div class="row items-center no-wrap">
        <span v-if="nurse.running" class="text-caption text-grey-7" role="status">{{ t("health.nurseAnswering") }}</span>
        <q-space />
        <q-btn data-test="open-chat" class="jot-h44" flat no-caps color="primary" :label="t('health.openChat')" to="/health/chat" />
      </div>
    </q-card-section>
  </q-card>
</template>

<script>
import { defineComponent, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import ICONS from "src/icons.js";
import { useSessionStore } from "src/stores/session.js";
import ChatRecorder from "components/ChatRecorder.vue";
import RecordButton from "components/RecordButton.vue";
import { useChatRecording } from "src/composables/chat-recording.js";
import { useConversation } from "src/composables/conversation.js";
import { NURSE_PLACE } from "../nurse-conversation.js";
import { useHealthStore } from "../stores/health.js";
import { useNurseStore } from "../stores/nurse.js";

const SUGGESTIONS = ["sleptWell", "headache", "tookReading"];

/**
 * The field that sends a message to the Nurse and opens the conversation,
 * where the answer comes, with the field's question, and that the page asked it, quoted above. What is written stays until it is sent.
 * What is said to its microphone goes to the Nurse as in the conversation, which opens for it.
 * `suggest` offers a few beginnings, which fill the field without sending.
 */
export default defineComponent({
  name: "TellNurse",
  components: { ChatRecorder, RecordButton },
  props: {
    suggest: { type: Boolean, default: false },
    intro: { type: Boolean, default: false },
  },
  setup() {
    const { t } = useI18n();
    const router = useRouter();
    const health = useHealthStore();
    const nurse = useNurseStore();
    const input = ref(null);
    const sending = ref(false);
    const failed = ref("");
    const touch = globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;

    function fill(text) {
      health.draft = text;
      input.value?.focus();
    }
    // As in the chat: a touch keyboard's Enter adds a line.
    function enter(event) {
      if (touch) return;
      event.preventDefault();
      send();
    }
    async function send() {
      const text = health.draft.trim();
      if (!text || sending.value || nurse.running) return;
      // What one account wrote is never put before the next.
      const session = useSessionStore();
      const who = () => `${session.nodeUrl}\n${session.speakerId}`;
      const mine = who();
      sending.value = true;
      failed.value = "";
      if (!nurse.loaded) await nurse.load();
      sending.value = false;
      if (who() !== mine) return;
      if (!nurse.loaded) {
        failed.value = t("health.unreachable");
        return;
      }
      health.draft = "";
      // Told what is answered: "good" alone could answer whatever the Nurse said last.
      // And who asked: the Nurse is given all of this as the member's words.
      const question = `> ${t("health.pageAsked", { question: t("health.howAreYou") })}`;
      const prompt = text.startsWith(question) ? text : `${question}\n\n${text}`;
      nurse.send(prompt).then((sent) => { if (!sent && !health.draft && who() === mine) health.draft = text; });
      router.push("/health/chat");
    }

    const { documents } = useConversation();
    onMounted(() => { if (documents.available === null) documents.load(); });
    const talking = ref(false);
    let heard = null;
    const { recorder, offered: canTalk, blocked: talkBlocked } = useChatRecording({
      place: NURSE_PLACE,
      async ready() {
        failed.value = "";
        if (!nurse.loaded) await nurse.load();
        if (!nurse.loaded) failed.value = t("health.unreachable");
        return nurse.loaded;
      },
      review: (saved) => { heard = saved; },
    });
    watch(recorder.state, (state) => {
      if (state === "draft") talking.value = true;
      if (state !== "idle") return;
      if (!recorder.problem.value) talking.value = false;
      // Only once its words are no longer a draft, which the conversation would take up again.
      if (!heard) return;
      // While the Nurse answers something else, the recording waits among the conversation's documents.
      if (!nurse.running) nurse.reviewRecording(heard);
      heard = null;
      router.push("/health/chat");
    }, { immediate: true });
    return { t, icons: ICONS, talking, recorder, canTalk, talkBlocked, SUGGESTIONS, health, nurse, input, sending, failed, fill, enter, send };
  },
});
</script>

<style scoped>
.tell-nurse {
  gap: 10px;
}
.tell-nurse__row {
  gap: 8px;
}
.tell-nurse__send {
  margin-bottom: 6px;
}
.tell-nurse__input :deep(.q-field__append) {
  align-self: flex-end;
}
.tell-nurse__recorder {
  margin: -8px -16px 0;
}
.tell-nurse__suggestions {
  gap: 8px;
}
</style>

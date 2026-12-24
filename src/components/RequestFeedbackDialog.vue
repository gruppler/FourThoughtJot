<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open) => $emit('update:modelValue', open)" @show="load">
    <q-card data-test="request-feedback" class="request-feedback" style="width: min(460px, 94vw)">
      <q-card-section class="row items-center no-wrap q-pb-sm">
        <div class="text-h6">{{ t("Request feedback") }}</div>
        <q-space />
        <q-btn v-close-popup flat round dense :icon="icons.close" :aria-label="t('Close')" />
      </q-card-section>
      <q-card-section class="q-pt-none">
        <div class="text-body2 ellipsis-2-lines q-mb-sm text-grey-8">{{ plain(entry.thought) }}</div>
        <q-input
          v-model="search"
          data-test="speaker-search"
          dense
          outlined
          clearable
          :placeholder="t('Find a speaker…')"
          :disable="loading || done"
        />
        <div data-test="speakers-sizer" class="request-feedback__sizer" :style="sizerStyle">
        <div ref="sized">
        <div v-if="loading" class="q-pa-md text-center"><q-spinner size="24px" /></div>
        <q-list v-else dense class="request-feedback__list q-mt-sm">
          <q-item v-if="!speakers.length" data-test="no-speakers">
            <q-item-section class="text-grey">{{ t("No other speakers to ask yet.") }}</q-item-section>
          </q-item>
          <q-item v-for="speaker in shown" :key="speaker.key" tag="label" data-test="speaker-option" :disable="!speaker.recipient || done">
            <q-item-section side>
              <q-checkbox
                :model-value="selected.has(speaker.key)"
                :disable="!speaker.recipient || done"
                @update:model-value="toggle(speaker)"
              />
            </q-item-section>
            <q-item-section>
              <q-item-label>{{ speaker.label }}</q-item-label>
              <q-item-label v-if="!speaker.recipient" caption>{{ t("Node update needed for feedback") }}</q-item-label>
            </q-item-section>
          </q-item>
        </q-list>
        </div>
        </div>
        <div v-for="line in status" :key="line" data-test="speakers-status" class="text-caption text-grey q-mt-xs">{{ line }}</div>
        <div v-if="message" data-test="request-message" class="q-mt-sm jot-selectable" :class="failed ? 'text-negative' : 'text-positive'" role="status">
          {{ message }}
        </div>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn
          data-test="request-send"
          unelevated
          no-caps
          color="primary"
          text-color="on-primary"
          :label="t('Request feedback')"
          :disable="!selected.size || done"
          :loading="sending"
          @click="send"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useNotificationsStore } from "stores/notifications";
import { useSessionStore } from "stores/session";
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import ICONS from "src/icons.js";
import { ownNodeId } from "src/utils/node-id.js";
import { distinctNames } from "src/utils/speaker-name.js";

const newRequestId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;

/**
 * Asks other speakers for a vote or reply on `entry`, as Rhizome's Share
 * dialog does: the speakers this node can reach (from accessible-speakers),
 * found by name and ticked, then one request for them all, which Rhizome
 * delivers and reports in Notifications. The request id changes with the
 * selection, so a retry of the same selection is not sent twice.
 */
export default defineComponent({
  name: "RequestFeedbackDialog",
  props: {
    modelValue: { type: Boolean, default: false },
    entry: { type: Object, required: true },
  },
  emits: ["update:modelValue"],
  setup(props) {
    const { t } = useI18n();
    const nameOf = useMentionNames();
    const plain = (text) => mentionText(text, nameOf);
    const session = useSessionStore();
    const speakers = ref([]);
    const nodes = ref([]);
    const loading = ref(false);
    const sending = ref(false);
    const done = ref(false);
    const failed = ref(false);
    const message = ref("");
    const search = ref("");
    const selected = ref(new Map());
    let requestId = newRequestId();

    async function load() {
      done.value = false;
      message.value = "";
      failed.value = false;
      selected.value = new Map();
      requestId = newRequestId();
      loading.value = true;
      try {
        const data = await useRhizome().accessibleSpeakers();
        nodes.value = data.nodes ?? [];
        // Rhizome 0.1.8 marks speakers who cannot be asked, such as Iris or one without an active account.
        const eligible = (data.speakers ?? []).filter((s) => s.feedback_eligible !== false);
        const nodeOf = (s) => s.source_node_id || s.serving_node_id;
        const shown = distinctNames(eligible.map((s) => ({ name: s.local_username || s.username, node: nodeOf(s) })));
        speakers.value = eligible.map((s, i) => {
          const node = nodeOf(s);
          return {
            key: `${node}:${s.source_id ?? s.speaker_key}`,
            label: `${shown[i] || t("Speaker")} · ${s.node_name || node}`,
            recipient: s.source_id && node ? { node_id: node, source_id: s.source_id } : null,
          };
        });
      } catch (err) {
        failed.value = true;
        message.value = err.message;
      } finally {
        loading.value = false;
      }
    }

    const shown = computed(() => {
      const q = (search.value ?? "").trim().toLowerCase();
      return q ? speakers.value.filter((s) => s.label.toLowerCase().includes(q)) : speakers.value;
    });

    const status = computed(() => {
      const lines = [];
      const away = nodes.value.filter((n) => n.available === false).map((n) => n.name || n.node_id);
      if (away.length) lines.push(t("Could not reach: {nodes}", { nodes: away.join(", ") }));
      const old = nodes.value.filter((n) => n.feedback_supported === false).map((n) => n.name || n.node_id);
      if (old.length) lines.push(t("Feedback requires an update on: {nodes}", { nodes: old.join(", ") }));
      return lines;
    });

    function toggle(speaker) {
      const next = new Map(selected.value);
      if (next.has(speaker.key)) next.delete(speaker.key);
      else next.set(speaker.key, speaker.recipient);
      selected.value = next;
      requestId = newRequestId();
    }

    async function target() {
      const { entry } = props;
      if (entry.remote) return { node_id: entry.peer_id, thought: String(entry.stake_id || entry.id) };
      if (!entry.stake_id) throw new Error(t("Reload the thought to get its share address."));
      return { node_id: await ownNodeId(session.nodeUrl), thought: String(entry.stake_id) };
    }

    async function send() {
      if (!selected.value.size || sending.value) return;
      sending.value = true;
      message.value = "";
      failed.value = false;
      try {
        const { requests } = await useRhizome().requestFeedback({
          request_id: requestId,
          target: await target(),
          recipients: [...selected.value.values()],
        });
        done.value = true;
        message.value = requests?.length ? t("Request queued. Delivery status is in Notifications.") : t("No requests were queued.");
        useNotificationsStore().refresh();
      } catch (err) {
        failed.value = true;
        message.value = err.message;
      } finally {
        sending.value = false;
      }
    }

    watch(() => props.entry?.id, () => {
      if (props.modelValue) load();
    });

    // The list's height follows its content smoothly, so the dialog grows and
    // shrinks as a search narrows the speakers instead of jumping.
    const sized = ref(null);
    const height = ref(null);
    let observer = null;
    watch(sized, (el) => {
      observer?.disconnect();
      observer = null;
      if (!el || typeof ResizeObserver === "undefined") return;
      observer = new ResizeObserver(() => {
        height.value = el.offsetHeight;
      });
      observer.observe(el);
    });
    onBeforeUnmount(() => observer?.disconnect());
    const sizerStyle = computed(() => (height.value === null ? {} : { height: `${height.value}px` }));

    return { t, plain, icons: ICONS, sized, sizerStyle, speakers, shown, status, loading, sending, done, failed, message, search, selected, load, toggle, send };
  },
});
</script>

<style scoped>
.request-feedback__sizer {
  overflow: hidden;
  transition: height 0.2s ease;
}
.request-feedback__list {
  max-height: 46vh;
  overflow-y: auto;
}
</style>

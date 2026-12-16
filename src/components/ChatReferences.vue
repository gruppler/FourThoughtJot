<template>
  <div class="chat-references column no-wrap">
    <!-- Thoughts slide in as they are attached, and fold away as they are removed. -->
    <transition-group
      tag="div"
      :data-test="list.length ? 'chat-references' : undefined"
      class="chat-references__list column no-wrap"
      :css="false"
      @enter="growIn"
      @leave="foldAway"
    >
      <thought-reference
        v-for="reference in list"
        :id="reference.id"
        :key="`${reference.peer_id ?? ''}:${reference.id}`"
        data-test="chat-reference"
        :peer-id="reference.peer_id"
        :preview="{ type: reference.type, thought: reference.thought }"
        @open="openThought(reference)"
      >
        <template #actions>
          <q-btn
            data-test="chat-reference-remove"
            class="thought-strip__action"
            flat
            size="sm"
            :icon="icons.close"
            :aria-label="t('Remove')"
            @click.stop="detach(reference)"
            @keydown.enter.stop
            @keydown.space.stop
          >
            <q-tooltip>{{ t("Remove") }}</q-tooltip>
          </q-btn>
        </template>
      </thought-reference>
    </transition-group>

    <q-slide-transition>
      <div v-if="open" data-test="chat-reference-picker" class="chat-references__picker column no-wrap">
        <div class="row items-start no-wrap chat-references__row">
          <q-input
            v-model="query"
            data-test="chat-reference-search"
            class="col"
            :label="t('Find a thought')"
            :hint="t('Words from a thought, or its id or link')"
            :debounce="250"
            dense
            outlined
            autofocus
            clearable
            @keydown.esc.stop="close"
          >
            <template #prepend><q-icon :name="icons.search" /></template>
          </q-input>
          <q-btn data-test="chat-reference-close" class="jot-square44" flat :icon="icons.close" :aria-label="t('Close')" @click="close" />
        </div>
        <div v-if="searching" class="row justify-center q-pa-sm"><q-spinner size="20px" /></div>
        <div v-else-if="failed" data-test="chat-reference-failed" class="text-caption text-negative q-px-sm">{{ failed }}</div>
        <div v-else-if="query.trim() && !results.length" data-test="chat-reference-none" class="text-caption text-grey-7 q-px-sm">
          {{ t("No thoughts found") }}
        </div>
        <div v-else class="chat-references__results column no-wrap" role="listbox" :aria-label="t('Find a thought')">
          <thought-strip
            v-for="entry in results"
            :key="`${entry.peer_id ?? ''}:${entry.id}`"
            data-test="chat-reference-option"
            class="chat-references__option"
            :type="entry.type"
            :icon="icons[entry.type] || icons.reference"
            one-line
            role="option"
            tabindex="0"
            @click="choose(entry)"
            @keydown.enter.prevent="choose(entry)"
            @keydown.space.prevent="choose(entry)"
          >
            {{ label(entry.thought) }}
          </thought-strip>
        </div>
      </div>
    </q-slide-transition>
  </div>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useChatStore } from "stores/chat";
import { useSessionStore } from "stores/session";
import { useRhizome } from "src/services/rhizome/index.js";
import { parseReference } from "src/services/rhizome/stake.js";
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import ThoughtStrip from "components/ThoughtStrip.vue";
import ThoughtReference from "components/ThoughtReference.vue";
import { foldAway, growIn } from "src/utils/height-transition.js";
import { useRouter } from "vue-router";
import ICONS from "src/icons.js";

const LIMIT = 6;

/**
 * The thoughts the next chat message points the agent at, each removable,
 * and (while `open`) a search for more: words from a thought find the
 * speaker's matches on their node; a thought's id or Jot link finds that
 * one. Choosing a thought attaches it and closes the search.
 *
 * With `references` (v-model), it edits that list instead of the next
 * message's: an earlier message being edited.
 */
export default defineComponent({
  name: "ChatReferences",
  components: { ThoughtStrip, ThoughtReference },
  props: {
    open: { type: Boolean, default: false },
    references: { type: Array, default: null },
  },
  emits: ["update:open", "update:references"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const chat = useChatStore();
    const session = useSessionStore();
    const nameOf = useMentionNames();
    const query = ref("");
    const results = ref([]);
    const searching = ref(false);
    const failed = ref("");
    let asked = 0;

    const own = computed(() => props.references !== null);
    const list = computed(() => (own.value ? props.references : chat.attached));
    const attachedAlready = (entry) => list.value.some((r) => r.id === String(entry.id) && r.peer_id === (entry.peer_id ?? null));

    async function search(text) {
      const started = ++asked;
      failed.value = "";
      const value = String(text ?? "").trim();
      if (!value) {
        results.value = [];
        searching.value = false;
        return;
      }
      searching.value = true;
      try {
        const id = parseReference(value, session.nodeUrl);
        let found;
        if (id !== null) {
          const { entry } = await useRhizome().reference(id);
          found = entry ? [entry] : [];
        } else {
          const { entries } = await useRhizome().list({ q: value, limit: LIMIT + list.value.length });
          found = entries ?? [];
        }
        if (started !== asked) return;
        results.value = found.filter((entry) => !attachedAlready(entry)).slice(0, LIMIT);
      } catch (err) {
        if (started !== asked) return;
        results.value = [];
        failed.value = err?.kind === "notFound" ? t("No thoughts found") : err?.message || t("No thoughts found");
      } finally {
        if (started === asked) searching.value = false;
      }
    }
    watch(query, (value) => search(value ?? ""));

    function close() {
      query.value = "";
      results.value = [];
      emit("update:open", false);
    }

    function choose(entry) {
      if (!own.value) chat.attach(entry);
      else if (!attachedAlready(entry)) {
        // As the chat store keeps an attachment: a peer's thought by its stake id.
        const reference = {
          id: String(entry.peer_id ? entry.stake_id || entry.id : entry.id),
          peer_id: entry.peer_id ?? null,
          type: entry.type ?? null,
          thought: String(entry.thought ?? ""),
        };
        emit("update:references", [...props.references, reference]);
      }
      close();
    }

    function detach(reference) {
      if (!own.value) return chat.detach(reference.id, reference.peer_id);
      emit("update:references", props.references.filter((r) => !(r.id === reference.id && r.peer_id === reference.peer_id)));
    }

    const label = (text) => mentionText(String(text ?? ""), nameOf);

    // Opens an attached thought's thread, through its peer when it has one.
    const router = useRouter();
    const openThought = (reference) =>
      router.push({ path: `/t/${encodeURIComponent(reference.id)}`, query: reference.peer_id ? { peer: reference.peer_id } : {} });

    return { t, icons: ICONS, chat, list, query, results, searching, failed, close, choose, detach, label, openThought, growIn, foldAway };
  },
});
</script>

<style scoped>
.chat-references {
  gap: 6px;
}
/* No thoughts: no room taken (it stays, to slide the next one in). */
.chat-references__list:empty {
  display: none;
}
.chat-references__list,
.chat-references__results {
  gap: 4px;
}
/* The search floats over the chat, so it brings its own surface. */
.chat-references__picker {
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  background: var(--jot-surface);
}
.chat-references__row {
  gap: 8px;
}
.chat-references__option {
  cursor: pointer;
}
.chat-references__option:hover,
.chat-references__option:focus-visible {
  background: var(--jot-surface-hover);
}
</style>

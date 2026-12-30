<template>
  <!-- A reply that arrives grows in when `enter` says so. -->
  <transition-group ref="root" tag="div" class="thread-tree jot-stack" :css="false" @enter="onEnter">
    <div
      v-for="{ item, depth, parent, joined } in rows"
      :key="String(item.entry.id)"
      data-test="node"
      class="thread-tree__node"
      :class="{
        'thread-tree__node--focus': isFocus(item.entry),
        'thread-tree__node--joined': joined,
        'thread-tree__node--shown': shownId === String(item.entry.id),
      }"
      :data-depth="depth"
      :data-node-id="String(item.entry.id)"
      :aria-current="isFocus(item.entry) ? 'true' : undefined"
    >
      <thought-card
        :entry="counted(item)"
        :peer-name="peerName"
        :reply-disabled="replyDisabled"
        :active="activeOf(item.entry)"
        :references="referencesOf(item.entry)"
        @reply="(entry) => $emit('reply', entry)"
        @vote="(entry) => $emit('vote', entry)"
        @open-reference="(id) => $emit('open-reference', id)"
      >
        <template v-if="parent && !joined" #answers>
          <thought-strip
            data-test="answers"
            class="thread-tree__answers cursor-pointer"
            role="button"
            tabindex="0"
            one-line
            :type="parent.type"
            :icon="icons.reply"
            :aria-label="`${t('Replying to {name}', { name: nameOf(parent) })}: ${plain(parent.thought)}`"
            @click.stop="show(parent.id)"
            @keydown.enter.stop="show(parent.id)"
            @keydown.space.stop.prevent="show(parent.id)"
          >
            <span class="text-weight-medium">{{ nameOf(parent) }}</span> {{ plain(parent.thought) }}
          </thought-strip>
        </template>
      </thought-card>
      <slot name="below" :entry="item.entry" :depth="depth" />
    </div>
  </transition-group>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import ThoughtCard from "components/ThoughtCard.vue";
import ThoughtStrip from "components/ThoughtStrip.vue";
import { revealBy } from "components/InlineActions.vue";
import { useMentionNames } from "src/composables/mention-names.js";
import { mentionText } from "src/utils/mentions.js";
import { speakerName } from "src/utils/speaker-name.js";
import ICONS from "src/icons.js";

const SHOWN_MS = 1200;

/**
 * The rows of a reply tree, each thought followed by its replies:
 * `{ item, depth, parent, joined }`. `parent` is the entry it answers, null
 * for a root, and `joined` whether that is the row just above.
 */
export function rowsOf(items, depth = 0, parent = null) {
  return items.flatMap((item, n) => [
    { item, depth, parent, joined: parent !== null && n === 0 },
    ...rowsOf(item.children, depth + 1, item.entry),
  ]);
}

/**
 * A reply tree from `buildTree` as one column of ThoughtCards, none indented,
 * so a long run of replies keeps its width. A line joins a reply to the card
 * above when that is what it answers; any other names what it answers in a
 * strip, which scrolls to that card when pressed. The `focusId` node is
 * highlighted; `replyDisabled` disables every Reply. The `below` slot
 * (`{ entry, depth }`) renders under each node's card, before its replies.
 * Each card's reply count is at least its replies in the tree.
 */
export default defineComponent({
  name: "ThreadTree",
  components: { ThoughtCard, ThoughtStrip },
  props: {
    items: { type: Array, required: true },
    focusId: { type: [String, Number], default: null },
    peerName: { type: String, default: "" },
    replyDisabled: { type: Boolean, default: false },
    // A node's references for its card; Open on one emits `open-reference`.
    referencesOf: { type: Function, default: () => [] },
    /** Which form is open below an entry: 'reply', 'vote' or null. */
    activeOf: { type: Function, default: () => null },
    /**
     * A `<transition-group>` enter hook, such as
     * `useArrivals(...).enter`; without one, nodes appear at once.
     */
    enter: { type: Function, default: null },
  },
  emits: ["reply", "vote", "open-reference"],
  setup(props) {
    const { t } = useI18n();
    const mentionName = useMentionNames();
    const plain = (text) => mentionText(text ?? "", mentionName);
    const nameOf = (entry) => speakerName(entry.local_username || entry.username || entry.speaker_id);
    const rows = computed(() => rowsOf(props.items));

    // The card a strip led to stands out for a moment, and has the keyboard's focus.
    const root = ref(null);
    const shownId = ref(null);
    let timer = null;
    function show(id) {
      const el = root.value?.$el.querySelector(`[data-node-id="${CSS.escape(String(id))}"]`);
      if (!el) return;
      const by = revealBy(el);
      if (by) globalThis.scrollBy?.({ top: by, behavior: "smooth" });
      el.querySelector('[data-test="open"]')?.focus({ preventScroll: true });
      shownId.value = String(id);
      clearTimeout(timer);
      timer = setTimeout(() => { shownId.value = null; }, SHOWN_MS);
    }
    onBeforeUnmount(() => clearTimeout(timer));
    const isFocus = (entry) => props.focusId !== null && String(entry.id) === String(props.focusId);
    // Rhizome's /thread entries carry no reply_count, so a card counts the
    // replies loaded under it, or the node's own count when that is higher.
    const counted = (item) => {
      const replies = Math.max(item.entry.reply_count ?? 0, item.children.length);
      return replies === item.entry.reply_count ? item.entry : { ...item.entry, reply_count: replies };
    };
    const onEnter = (el, done) => (props.enter ? props.enter(el, done) : done());
    return { t, icons: ICONS, root, rows, plain, nameOf, show, shownId, isFocus, counted, onEnter };
  },
});
</script>

<style scoped>
/*
 * A non-wrapping stack (`jot-stack`): Quasar's `.column` wraps, and a wrapping
 * line is as wide as its widest item's content. The space above each card is
 * its own padding, which grows in with it and holds the line to what it answers.
 */
.thread-tree {
  gap: 0;
}
.thread-tree__node {
  position: relative;
}
.thread-tree__node + .thread-tree__node {
  padding-top: 24px;
}
.thread-tree__node + .thread-tree__node--joined {
  padding-top: 14px;
}
/* From the card above to this one, in line with their type badges. */
.thread-tree__node--joined::before {
  content: "";
  position: absolute;
  top: 0;
  left: 34px;
  width: 3px;
  height: 14px;
  background: color-mix(in srgb, var(--jot-surface) 40%, #7f7f7f);
}
.thread-tree__answers {
  min-height: 36px;
  margin-bottom: 8px;
}
.thread-tree__answers:hover {
  background: var(--jot-surface-hover);
}
.thread-tree__answers:focus-visible {
  outline: 2px solid var(--jot-primary-ink);
  outline-offset: -2px;
}
.thread-tree__node--shown > :first-child {
  animation: thread-tree-shown 1.2s ease-out;
}
@keyframes thread-tree-shown {
  from,
  40% {
    outline: 4px solid var(--card-type);
  }
}
/*
 * A ring outside the card in the card's own type, whatever type is selected;
 * ThoughtCard sets both variables. On the light theme it is the type's ink
 * (`--card-ink`), which reaches 3:1 on white where some type colours do not;
 * on the dark theme it is the type colour (`--card-type`), matching the edge.
 * An outline, because the flat card's `no-shadow` removes any box-shadow.
 * `.body--dark` is written plainly: a scoped `:global(...)` would replace the
 * whole selector.
 */
.thread-tree__node--focus > :first-child {
  outline: 2px solid var(--card-ink);
}
.body--dark .thread-tree__node--focus > :first-child {
  outline-color: var(--card-type);
}
</style>

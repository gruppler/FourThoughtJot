<template>
  <!-- A node, or a new level of replies, that arrives grows in when `enter` says so. -->
  <transition-group tag="div" class="thread-tree jot-stack" :css="false" @enter="onEnter">
    <template v-for="item in items" :key="String(item.entry.id)">
      <div
        data-test="node"
        class="thread-tree__node"
        :class="{ 'thread-tree__node--focus': isFocus(item.entry) }"
        :data-depth="depth"
        :data-node-id="String(item.entry.id)"
        :aria-current="isFocus(item.entry) ? 'true' : undefined"
        :style="{ marginLeft: `${Math.min(depth, MAX_DEPTH) * INDENT}px` }"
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
        />
        <slot name="below" :entry="item.entry" :depth="depth" />
      </div>
      <thread-tree
        v-if="item.children.length"
        :items="item.children"
        :depth="depth + 1"
        :focus-id="focusId"
        :peer-name="peerName"
        :reply-disabled="replyDisabled"
        :references-of="referencesOf"
        :active-of="activeOf"
        :enter="enter"
        @reply="(entry) => $emit('reply', entry)"
        @vote="(entry) => $emit('vote', entry)"
        @open-reference="(id) => $emit('open-reference', id)"
      >
        <template #below="scope"><slot name="below" v-bind="scope" /></template>
      </thread-tree>
    </template>
  </transition-group>
</template>

<script>
import { defineComponent } from "vue";
import ThoughtCard from "components/ThoughtCard.vue";

const MAX_DEPTH = 6;
const INDENT = 16;

/**
 * A reply tree from `buildTree`, one ThoughtCard per node, each level
 * indented one step up to `MAX_DEPTH`; deeper levels keep that indent. The
 * `focusId` node is highlighted; `replyDisabled` disables every Reply. The
 * `below` slot (`{ entry, depth }`) renders under each node's card, before
 * its replies. Each card's reply count is at least its replies in the tree.
 */
export default defineComponent({
  name: "ThreadTree",
  components: { ThoughtCard },
  props: {
    items: { type: Array, required: true },
    depth: { type: Number, default: 0 },
    focusId: { type: [String, Number], default: null },
    peerName: { type: String, default: "" },
    replyDisabled: { type: Boolean, default: false },
    // A node's references for its card; Open on one emits `open-reference`.
    referencesOf: { type: Function, default: () => [] },
    /** Which form is open below an entry: 'reply', 'vote' or null. */
    activeOf: { type: Function, default: () => null },
    /**
     * A `<transition-group>` enter hook for every level, such as
     * `useArrivals(...).enter`; without one, nodes appear at once.
     */
    enter: { type: Function, default: null },
  },
  emits: ["reply", "vote", "open-reference"],
  setup(props) {
    const isFocus = (entry) => props.focusId !== null && String(entry.id) === String(props.focusId);
    // Rhizome's /thread entries carry no reply_count, so a card counts the
    // replies loaded under it, or the node's own count when that is higher.
    const counted = (item) => {
      const replies = Math.max(item.entry.reply_count ?? 0, item.children.length);
      return replies === item.entry.reply_count ? item.entry : { ...item.entry, reply_count: replies };
    };
    const onEnter = (el, done) => (props.enter ? props.enter(el, done) : done());
    return { MAX_DEPTH, INDENT, isFocus, counted, onEnter };
  },
});
</script>

<style scoped>
/*
 * A non-wrapping stack: Quasar's `.column` wraps, and a wrapping flex line is
 * as wide as its widest item's content, which stretches every card in the
 * level past the column whenever a nested reply needs more room.
 */
.thread-tree {
  gap: 8px;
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

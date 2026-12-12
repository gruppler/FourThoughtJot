<template>
  <div class="thread-tree column q-gutter-y-sm">
    <template v-for="item in items" :key="String(item.entry.id)">
      <div
        data-test="node"
        class="thread-tree__node"
        :class="{ 'thread-tree__node--focus': isFocus(item.entry) }"
        :data-depth="depth"
        :aria-current="isFocus(item.entry) ? 'true' : undefined"
        :style="{ marginLeft: `${Math.min(depth, MAX_DEPTH) * INDENT}px` }"
      >
        <thought-card
          :entry="item.entry"
          :peer-name="peerName"
          :reply-disabled="replyDisabled"
          @reply="(entry) => $emit('reply', entry)"
          @vote="(entry) => $emit('vote', entry)"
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
        @reply="(entry) => $emit('reply', entry)"
        @vote="(entry) => $emit('vote', entry)"
      >
        <template #below="scope"><slot name="below" v-bind="scope" /></template>
      </thread-tree>
    </template>
  </div>
</template>

<script>
import { defineComponent } from "vue";
import ThoughtCard from "components/ThoughtCard.vue";

const MAX_DEPTH = 6;
const INDENT = 16;

/**
 * A reply tree from `buildTree`, one ThoughtCard per node, each level
 * indented one step up to `MAX_DEPTH`; deeper levels keep that indent. The
 * `focusId` node is highlighted; `replyDisabled` disables every Reply. The `below` slot (`{ entry, depth }`)
 * renders under each node's card, before its replies.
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
  },
  emits: ["reply", "vote"],
  setup(props) {
    const isFocus = (entry) => props.focusId !== null && String(entry.id) === String(props.focusId);
    return { MAX_DEPTH, INDENT, isFocus };
  },
});
</script>

<style scoped>
/*
 * A ring outside the card in the card's own type colour (`--card-type`, set
 * by ThoughtCard), so it matches the type edge whatever type is selected.
 * An outline, because the flat card's `no-shadow` removes any box-shadow.
 */
.thread-tree__node--focus > :first-child {
  outline: 2px solid var(--card-type);
}
</style>

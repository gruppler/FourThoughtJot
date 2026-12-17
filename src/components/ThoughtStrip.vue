<template>
  <div ref="root" class="thought-strip row no-wrap" :class="full ? 'items-start' : 'items-center'" :style="{ borderLeftColor: edge }">
    <q-icon v-if="icon" class="thought-strip__icon" :class="{ 'thought-strip__icon--top': full }" :name="icon" size="18px" />
    <div class="col thought-strip__body">
      <div v-if="caption || $slots.caption" class="text-caption text-grey-7 ellipsis"><slot name="caption">{{ caption }}</slot></div>
      <div
        class="thought-strip__text jot-selectable"
        :class="{ 'thought-strip__text--one': oneLine && !full, 'thought-strip__text--full': full }"
      >
        <slot />
      </div>
      <slot name="footer" />
    </div>
    <slot name="actions" />
  </div>
</template>

<script>
import { computed, defineComponent, nextTick, ref, watch } from "vue";
import { TYPE_HEX } from "src/utils/type-color.js";
import { resizeFrom } from "src/utils/height-transition.js";

/**
 * A thought shown small, as a stake is: a left edge in its type's colour
 * (grey while the type is unknown) on a faint tint, an optional icon and
 * caption, the text in the default slot (two lines, one with `oneLine`, or
 * all of it with `full`, its contents then aligned to the top), more under
 * it in the `footer` slot, and buttons in the `actions` slot (each a flat
 * `size="sm"` q-btn with the `thought-strip__action` class).
 */
export default defineComponent({
  name: "ThoughtStrip",
  props: {
    type: { type: String, default: "" },
    caption: { type: String, default: "" },
    icon: { type: String, default: "" },
    oneLine: { type: Boolean, default: false },
    // The whole text, unclamped, kept as written.
    full: { type: Boolean, default: false },
  },
  setup(props) {
    const edge = computed(() => TYPE_HEX[props.type] ?? "rgba(127, 127, 127, 0.5)");
    // Unfolding to the whole text, or folding back to a line, eases between the two heights.
    const root = ref(null);
    watch(
      () => props.full,
      async () => {
        const el = root.value;
        if (!el) return;
        const from = el.offsetHeight;
        await nextTick();
        resizeFrom(el, from, { fade: false });
      },
      { flush: "pre" }
    );
    return { edge, root };
  },
});
</script>

<style scoped>
/* A button in the actions slot fills the strip's right end: a tall target
   squared off against the strip's rounded corner. */
:slotted(.thought-strip__action) {
  align-self: stretch;
  min-width: 40px;
  margin: -4px -4px -4px 0;
  border-radius: 0 4px 4px 0;
}
.thought-strip {
  gap: 8px;
  padding: 4px 4px 4px 10px;
  border-left: 4px solid;
  border-radius: 4px;
  background: var(--jot-surface-tint);
}
.thought-strip__icon {
  opacity: 0.7;
}
/* Level with the first line: the caption's, when there is one. */
.thought-strip__icon--top {
  margin-top: 1px;
}
.thought-strip__body {
  min-width: 0;
}
.thought-strip__text {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 0.875rem;
}
.thought-strip__text--one {
  -webkit-line-clamp: 1;
}
.thought-strip__text--full {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>

<template>
  <div class="inline-actions">
    <q-slide-transition @show="reveal(vote)">
      <div v-if="voting" ref="vote" data-test="inline-vote" class="inline-actions__form">
        <div class="inline-actions__tray">
          <vote-panel :entry-id="entry.id" />
        </div>
      </div>
    </q-slide-transition>
    <q-slide-transition @show="reveal(reply)">
      <div v-if="replying" ref="reply" data-test="inline-reply" class="inline-actions__form">
        <div class="inline-actions__tray">
          <thought-composer
            data-test="reply-composer"
            compact
            @staked="(staked) => $emit('staked', staked)"
            @queued="$emit('queued')"
          />
        </div>
      </div>
    </q-slide-transition>
  </div>
</template>

<script>
import { defineComponent, onBeforeUnmount, ref } from "vue";
import VotePanel from "components/VotePanel.vue";
import ThoughtComposer from "components/ThoughtComposer.vue";

const GAP = 12;
const bottomOf = (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0;

/**
 * How far to scroll the page so all of `el` shows between what covers the
 * top (the app header and the feed's, thread's or chat's sticky bar) and what
 * covers the bottom (the footer nav, the chat's message box or a phone
 * keyboard, whichever is highest). The
 * feed hides its compose button while a form is open. Only as
 * far as needed; a form taller than the room keeps its top in view.
 */
export function revealBy(el) {
  if (!el?.getBoundingClientRect) return 0;
  const rect = el.getBoundingClientRect();
  const viewport = globalThis.visualViewport;
  const keyboardTop = viewport ? viewport.offsetTop + viewport.height : globalThis.innerHeight;
  const footerTop = document.querySelector(".q-footer")?.getBoundingClientRect().top ?? globalThis.innerHeight;
  const composerTop = document.querySelector(".chat-page__bottom")?.getBoundingClientRect().top ?? Infinity;
  const bottom = Math.min(keyboardTop, footerTop, composerTop) - GAP;
  const top = Math.max(bottomOf(".q-header"), bottomOf('[data-test="filters-bar"]'), bottomOf('[data-test="thread-bar"]'), bottomOf(".chat-page__header")) + GAP;
  if (rect.top < top) return rect.top - top;
  if (rect.bottom > bottom) return Math.min(rect.bottom - bottom, rect.top - top);
  return 0;
}

/**
 * The vote panel and reply composer under a thought card, each sliding open
 * and shut. Which is open comes from `useInlineActions`; outcomes of the
 * composer are passed on as `staked` and `queued`. An opened form scrolls
 * into view (`revealBy`) as far as it needs to, and again while open when the
 * visual viewport shrinks (a phone's keyboard coming up), so all of it shows
 * above the keyboard.
 */
export default defineComponent({
  name: "InlineActions",
  components: { VotePanel, ThoughtComposer },
  props: {
    entry: { type: Object, required: true },
    voting: { type: Boolean, default: false },
    replying: { type: Boolean, default: false },
  },
  emits: ["staked", "queued"],
  setup(props) {
    const vote = ref(null);
    const reply = ref(null);
    const reveal = (el) => {
      const by = revealBy(el);
      if (by) globalThis.scrollBy?.({ top: by, behavior: "smooth" });
    };
    const open = () => (props.replying ? reply.value : props.voting ? vote.value : null);
    const viewport = globalThis.visualViewport;
    const resized = () => reveal(open());
    viewport?.addEventListener("resize", resized);
    onBeforeUnmount(() => viewport?.removeEventListener("resize", resized));
    return { vote, reply, reveal };
  },
});
</script>

<style scoped>
/* A tray hanging from the card above, closed off at the bottom. */
.inline-actions__tray {
  margin: 0 8px 8px;
  padding: 12px 16px 16px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-top: 0;
  border-radius: 0 0 8px 8px;
  background: var(--jot-surface-tint);
}
.body--dark .inline-actions__tray {
  border-color: rgba(255, 255, 255, 0.28);
}
</style>

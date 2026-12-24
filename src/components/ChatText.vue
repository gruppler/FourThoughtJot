<template>
  <div class="chat-text jot-selectable">
    <blockquote v-if="parts.quote" data-test="chat-quote" class="chat-text__quote">{{ parts.quote }}</blockquote>
    <div>{{ parts.text }}</div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";

/**
 * What a person wrote in a chat, as they wrote it. Lines quoted at its start
 * (`> `, then an empty line) are what it answers, and are drawn as a quotation.
 */
export default defineComponent({
  name: "ChatText",
  props: { text: { type: String, required: true } },
  setup(props) {
    const parts = computed(() => {
      const [, quote, text] = /^((?:> .*\n)+)\n([\s\S]*\S[\s\S]*)$/.exec(props.text) ?? [];
      return quote ? { quote: quote.trimEnd().replace(/^> /gm, ""), text } : { quote: "", text: props.text };
    });
    return { parts };
  },
});
</script>

<style scoped>
.chat-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.chat-text__quote {
  margin: 0 0 6px;
  padding: 0 0 0 10px;
  border-left: 3px solid currentColor;
  font-size: inherit;
  opacity: 0.75;
}
</style>

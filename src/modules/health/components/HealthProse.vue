<template>
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div class="health-prose jot-selectable" v-html="html" />
</template>

<script>
import { computed, defineComponent } from "vue";
import { safeMarkdown } from "src/utils/safe-markdown.js";

/** What an agent wrote, its Markdown shown safely. */
export default defineComponent({
  name: "HealthProse",
  props: { text: { type: String, default: "" } },
  setup: (props) => ({ html: computed(() => safeMarkdown(props.text)) }),
});
</script>

<style scoped>
.health-prose {
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.health-prose :deep(:first-child) {
  margin-top: 0;
}
.health-prose :deep(:last-child) {
  margin-bottom: 0;
}
.health-prose :deep(p),
.health-prose :deep(ul),
.health-prose :deep(ol) {
  margin: 0 0 0.7em;
}
.health-prose :deep(ul),
.health-prose :deep(ol) {
  padding-left: 1.4em;
}
.health-prose :deep(h1),
.health-prose :deep(h2),
.health-prose :deep(h3),
.health-prose :deep(h4) {
  margin: 1em 0 0.3em;
  font-size: 1.05rem;
  font-weight: 600;
  line-height: 1.4;
}
.health-prose :deep(table) {
  display: block;
  overflow-x: auto;
  border-collapse: collapse;
}
.health-prose :deep(th),
.health-prose :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--jot-surface-hover);
  text-align: left;
  vertical-align: top;
}
.health-prose :deep(a) {
  color: var(--jot-primary-ink);
}
</style>

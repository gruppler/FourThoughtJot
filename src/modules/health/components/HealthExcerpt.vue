<template>
  <div class="health-excerpt jot-selectable">{{ words }}</div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { safeMarkdown } from "src/utils/safe-markdown.js";

/** The first lines of a longer text, without its headings. */
export default defineComponent({
  name: "HealthExcerpt",
  props: { text: { type: String, default: "" } },
  setup(props) {
    const words = computed(() => {
      const page = new DOMParser().parseFromString(safeMarkdown(props.text), "text/html");
      for (const el of page.querySelectorAll("h1, h2, h3, h4, h5, h6, table")) el.remove();
      return page.body.textContent.replace(/\s+/g, " ").trim().slice(0, 400);
    });
    return { words };
  },
});
</script>

<style scoped>
.health-excerpt {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  padding: 0 14px;
  /* Not padding, which a clamped box shows cut-off text in. */
  border: solid var(--jot-surface);
  border-width: 10px 0;
  border-radius: 8px;
  background: var(--jot-surface);
  line-height: 1.5;
}
</style>

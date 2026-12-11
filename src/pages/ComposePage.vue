<template>
  <q-page class="compose-page q-pa-md">
    <thought-composer @staked="staked" @queued="staked" />
  </q-page>
</template>

<script>
import { defineComponent, onBeforeUnmount, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useComposerStore } from "stores/composer";
import { parseReference } from "src/services/rhizome/stake.js";
import { useSessionStore } from "stores/session";
import ThoughtComposer from "components/ThoughtComposer.vue";

const PREFILL_KEYS = ["text", "title", "ref", "reply"];

const first = (value) => (Array.isArray(value) ? value[0] : value);

function isWebUrl(text) {
  if (!/^https?:\/\//i.test(text ?? "")) return false;
  try {
    new URL(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The composer page. `?text`, `?ref` (a thought id or thread URL) and
 * `?reply` (a thought id) prefill the draft once, then leave the URL so a
 * reload does not apply them again. `?title` comes from the Web Share
 * Target and becomes the thought only when there is no `?text`. A `?ref`
 * that is not a thought but an http(s) URL (a shared web page) is appended
 * to the thought on its own line.
 */
export default defineComponent({
  name: "ComposePage",
  components: { ThoughtComposer },
  setup() {
    const route = useRoute();
    const router = useRouter();
    const composer = useComposerStore();
    const session = useSessionStore();

    onMounted(async () => {
      const query = route.query;
      if (!PREFILL_KEYS.some((key) => key in query)) return;
      await composer.load();
      const text = first(query.text) || first(query.title);
      if (text) composer.update({ thought: text });
      const refText = first(query.ref);
      const ref = parseReference(refText, session.nodeUrl);
      if (ref !== null) composer.addReference({ id: ref });
      else if (isWebUrl(refText)) {
        const thought = composer.draft.thought;
        composer.update({ thought: thought ? `${thought}\n${refText}` : refText });
      }
      const reply = parseReference(first(query.reply), session.nodeUrl);
      if (reply !== null) composer.setReplyTarget({ id: reply });
      const rest = Object.fromEntries(Object.entries(query).filter(([key]) => !PREFILL_KEYS.includes(key)));
      await router.replace({ path: route.path, query: rest, hash: route.hash });
    });

    // The composer store outlives this page; leaving always restores single mode.
    onBeforeUnmount(() => {
      composer.mode = "single";
    });

    // A multi run can report several stakes and a queue; the first navigates.
    let leaving = false;
    const staked = () => {
      if (leaving) return;
      leaving = true;
      router.push("/");
    };

    return { staked };
  },
});
</script>

<style scoped>
.compose-page {
  max-width: 600px;
}
</style>

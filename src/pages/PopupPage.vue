<template>
  <q-card class="popup-page" square flat>
    <q-card-section class="row items-center no-wrap q-py-sm">
      <div class="col text-subtitle1">{{ t("appTitle") }}</div>
      <a
        v-if="session.nodeUrl"
        data-test="open-jot"
        class="text-primary"
        :href="`${session.nodeUrl}/compose`"
        target="_blank"
        rel="noopener"
      >{{ t("Open Jot") }}</a>
    </q-card-section>

    <q-card-section v-if="session.status === 'anonymous'" data-test="logged-out" class="column q-gutter-sm">
      <div>{{ t("Log in from Options to stake.") }}</div>
      <div>
        <q-btn data-test="open-options" color="primary" :label="t('Open Options')" @click="openOptions" />
      </div>
    </q-card-section>

    <q-card-section v-else class="q-pt-none">
      <q-banner v-if="success" data-test="success" class="bg-positive text-white q-mb-sm" dense>
        {{ t(success === "queued" ? "Saved to the outbox" : "Staked") }}
      </q-banner>
      <q-chip
        v-if="page"
        data-test="context"
        class="q-ml-none"
        icon="url"
        removable
        dense
        :title="page.url"
        @remove="page = null"
      >
        <span class="ellipsis context-label">{{ page.title || page.url }}</span>
      </q-chip>
      <thought-composer v-if="!success" compact @staked="staked" @queued="queued" />
    </q-card-section>
  </q-card>
</template>

<script>
import { defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { threadId } from "src/services/rhizome/stake.js";
import { useSessionStore } from "stores/session";
import { KEYS, getKV } from "src/persistence/index.js";
import ThoughtComposer from "components/ThoughtComposer.vue";

const CLOSE_MS = 1500;

const webext = () => globalThis.browser ?? globalThis.chrome;

/**
 * The extension popup. Prefills from the context menu's saved selection, or
 * else asks the background for the active tab's selection. The page's URL and
 * title are shown for context only and never staked; a Jot thread URL on the
 * home node adds that thought as a reference. Text never replaces a thought
 * already in the draft. After a stake only the success banner shows until
 * the popup closes.
 */
export default defineComponent({
  name: "PopupPage",
  components: { ThoughtComposer },
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();
    const composer = useComposerStore();
    const page = ref(null);
    const success = ref(false);
    let closeTimer;

    async function prefill() {
      const kv = getKV();
      let source = null;
      try {
        source = await kv.get(KEYS.popupPrefill);
        if (source) await kv.remove(KEYS.popupPrefill);
      } catch {}
      if (!source) {
        try {
          source = await webext().runtime.sendMessage({ type: "selection.get" });
        } catch {}
      }
      return source && typeof source === "object" ? source : {};
    }

    onMounted(async () => {
      const [{ text, url, title }] = await Promise.all([prefill(), composer.load()]);
      const thought = typeof text === "string" ? text.trim() : "";
      if (thought && !composer.draft.thought) composer.update({ thought });
      if (url) {
        page.value = { url, title: title ?? "" };
        const id = threadId(url, session.nodeUrl);
        if (id !== null) composer.addReference({ id });
      }
    });

    // `success` is false, "staked" or "queued".
    // A multi run can report several stakes and a queue; the first counts.
    function done(kind) {
      if (success.value) return;
      success.value = kind;
      closeTimer = setTimeout(() => window.close(), CLOSE_MS);
    }
    const staked = () => done("staked");
    const queued = () => done("queued");

    onBeforeUnmount(() => clearTimeout(closeTimer));

    const openOptions = () => webext().runtime.openOptionsPage();

    return { t, session, page, success, staked, queued, openOptions };
  },
});
</script>

<style scoped>
.popup-page {
  width: 380px;
}
.context-label {
  max-width: 300px;
}
</style>

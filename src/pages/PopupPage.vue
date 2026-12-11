<template>
  <q-card class="popup-page" square flat>
    <q-card-section class="popup-page__header row items-center no-wrap q-py-sm">
      <div class="col ellipsis text-subtitle1">{{ t("appTitle") }}</div>
      <q-btn
        v-if="pageLink && session.status !== 'anonymous' && !success"
        data-test="page-link"
        flat
        dense
        no-caps
        padding="4px 8px"
        :icon="linked ? 'check' : 'link'"
        :label="t(linked ? 'Page link added' : 'Add page link')"
        :disable="linked || composer.staking"
        @click="addPageLink"
      >
        <q-tooltip class="popup-page__url" max-width="340px">{{ pageLink }}</q-tooltip>
      </q-btn>
      <q-btn
        v-if="session.nodeUrl"
        data-test="open-jot"
        flat
        round
        dense
        :color="colors.color"
        icon="open_external"
        :href="`${session.nodeUrl}/compose`"
        target="_blank"
        rel="noopener"
        :aria-label="t('Open Jot')"
      >
        <q-tooltip>{{ t("Open Jot") }}</q-tooltip>
      </q-btn>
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
      <thought-composer v-if="!success" compact @staked="staked" @queued="queued" />
    </q-card-section>
  </q-card>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { threadId } from "src/services/rhizome/stake.js";
import { useSessionStore } from "stores/session";
import { KEYS, getKV } from "src/persistence/index.js";
import { appendWebUrl, isWebUrl } from "src/composables/compose-dialog.js";
import ThoughtComposer from "components/ThoughtComposer.vue";
import { typeColor } from "src/utils/type-color.js";

const CLOSE_MS = 1500;

const webext = () => globalThis.browser ?? globalThis.chrome;

/**
 * The extension popup. Prefills from the context menu's saved selection, or
 * else asks the background for the active tab's selection. Offers the page's
 * http(s) URL as an opt-in "Add page link", which appends it to the thought;
 * nothing about the page is staked otherwise. A Jot thread URL on the home
 * node adds that thought as a reference instead. Text never replaces a
 * thought already in the draft. After a stake only the success banner shows until
 * the popup closes.
 */
export default defineComponent({
  name: "PopupPage",
  components: { ThoughtComposer },
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();
    const composer = useComposerStore();
    const pageLink = ref(null);
    // The URL counts as added only as a whole whitespace-separated token.
    const linked = computed(() => composer.draft.thought.split(/\s+/).includes(pageLink.value));
    const success = ref(false);
    const colors = computed(() => typeColor(composer.draft.type));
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
      const [{ text, url }] = await Promise.all([prefill(), composer.load()]);
      const thought = typeof text === "string" ? text.trim() : "";
      if (thought && !composer.draft.thought) composer.update({ thought });
      const id = threadId(url, session.nodeUrl);
      if (id !== null) composer.addReference({ id });
      else if (isWebUrl(url)) pageLink.value = url;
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
    const addPageLink = () => appendWebUrl(composer, pageLink.value);

    return { t, session, composer, colors, pageLink, linked, success, staked, queued, openOptions, addPageLink };
  },
});
</script>

<style scoped>
.popup-page {
  width: 380px;
}
.popup-page__header {
  gap: 4px;
}
</style>

<style>
.popup-page__url {
  word-break: break-all;
}
</style>

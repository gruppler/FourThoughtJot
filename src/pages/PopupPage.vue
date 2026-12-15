<template>
  <q-card class="popup-page" square flat>
    <q-card-section class="popup-page__header row items-center no-wrap q-py-sm">
      <q-avatar data-test="app-icon" size="28px">
        <img :src="appIcon" alt="" />
      </q-avatar>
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
        v-if="session.status !== 'anonymous'"
        data-test="open-jot"
        flat
        round
        dense
        color="primary"
        icon="open_external"
        :href="feedUrl"
        target="_blank"
        rel="noopener"
        :aria-label="openTip"
        @click="openJot"
      >
        <q-tooltip>{{ openTip }}</q-tooltip>
      </q-btn>
    </q-card-section>

    <q-card-section v-if="session.status === 'anonymous'" data-test="logged-out" class="column q-gutter-sm">
      <div>{{ t("Log in from Options to stake.") }}</div>
      <div>
        <q-btn data-test="open-options" color="primary" text-color="on-primary" :label="t('Open Options')" @click="openOptions" />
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
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import appIcon from "src/assets/app-icon.svg";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { threadId } from "src/services/rhizome/stake.js";
import { useSessionStore } from "stores/session";
import { KEYS, getKV } from "src/persistence/index.js";
import { appendWebUrl, isWebUrl } from "src/composables/compose-dialog.js";
import ThoughtComposer from "components/ThoughtComposer.vue";
import { useSettingsStore } from "stores/settings";
import { sidePanel } from "src/services/side-panel.js";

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

    const addPageLink = () => appendWebUrl(composer, pageLink.value);
    // The extension's own app, on the feed, composing. The home node is a
    // Rhizome server and serves no Jot pages.
    const COMPOSE_PATH = "www/index.html#/#compose";
    const OPTIONS_PATH = "www/index.html#/options";
    const feedUrl = webext().runtime.getURL(COMPOSE_PATH);
    // In the browser's side panel where it has one and the user has not chosen a tab.
    const settings = useSettingsStore();
    const panel = sidePanel(webext());
    const inPanel = computed(() => Boolean(panel) && settings.openIn === "panel");
    const openTip = computed(() => (inPanel.value ? t("Open Jot in the side panel") : t("Open Jot")));
    // The panel shows what this popup's one way out leads to: Options while
    // logged out, Jot composing otherwise. Prepared ahead, as the click must
    // open the panel at once.
    const panelPath = computed(() => (session.status === "anonymous" ? OPTIONS_PATH : COMPOSE_PATH));
    const settingsLoaded = ref(false);
    onMounted(async () => {
      await settings.load();
      settingsLoaded.value = true;
    });
    watch([settingsLoaded, inPanel, panelPath], ([loaded, panelled, path]) => {
      if (loaded && panelled) panel.prepare(path);
    });

    /** Opens Options in the side panel when the user chose the panel, else as the browser does. */
    function openOptions() {
      if (!inPanel.value) return webext().runtime.openOptionsPage();
      panel.open().then(
        () => window.close(),
        () => {
          webext().runtime.openOptionsPage();
          window.close();
        }
      );
    }

    /**
     * Saves the draft for the app to read, then opens the side panel; its
     * link opens a tab where there is no panel, or when opening one fails.
     */
    function openJot(event) {
      composer.flush();
      if (!inPanel.value) return;
      event.preventDefault();
      // Called at once: the browser opens a panel only during the click.
      panel.open().then(
        () => window.close(),
        () => {
          webext().tabs?.create?.({ url: feedUrl });
          window.close();
        }
      );
    }

    return { t, appIcon, session, composer, pageLink, linked, success, staked, queued, openOptions, addPageLink, feedUrl, openTip, openJot };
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

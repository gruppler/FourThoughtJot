<template>
  <div v-if="session.status === 'unknown'" class="fullscreen flex flex-center">
    <q-spinner size="3em" color="primary" />
  </div>
  <router-view v-else />
</template>

<script>
import { defineComponent, onBeforeUnmount, watch } from "vue";
import { useQuasar } from "quasar";
import { useRouter } from "vue-router";
import { useSessionStore } from "stores/session";
import { useSettingsStore } from "stores/settings";
import { useOutboxStore } from "stores/outbox";
import { useComposerStore } from "stores/composer";
import { watchSessionExpiry } from "src/router/session-redirect.js";
import { resetOnSessionChange } from "src/stores/reset-on-session.js";
import { revalidateOnSessionChange } from "src/services/session-sync.js";
import { useTypeTheme } from "src/composables/type-theme.js";
import ICONS from "./icons";

export default defineComponent({
  name: "App",
  setup() {
    const session = useSessionStore();
    const settings = useSettingsStore();
    const $q = useQuasar();

    $q.dark.set(settings.dark);
    watch(() => settings.dark, (val) => $q.dark.set(val));
    useTypeTheme();

    $q.iconMapFn = (name) => {
      const icon = ICONS[name];
      if (icon !== undefined) return { icon };
    };

    onBeforeUnmount(watchSessionExpiry(useRouter(), session));
    onBeforeUnmount(resetOnSessionChange());
    // Tabs and extension pages share the session cookie, so another context
    // may have signed in as someone else.
    onBeforeUnmount(revalidateOnSessionChange(session));
    session.init().catch(() => {});
    settings.load();

    // Covers the session found at start and any later login. The stored
    // draft is applied only for its owner; its type sets the primary colour.
    const outbox = useOutboxStore();
    const composer = useComposerStore();
    const flushOutbox = () => outbox.load().then(() => outbox.flush());
    watch(
      () => session.status,
      (status) => {
        if (status !== "authenticated") return;
        composer.load();
        flushOutbox();
      },
      { immediate: true }
    );
    // An app that started offline learns its session once back online; the
    // watch above then flushes.
    const onOnline = () => {
      if (session.status === "authenticated") flushOutbox();
      else session.init().catch(() => {});
    };
    window.addEventListener("online", onOnline);
    onBeforeUnmount(() => window.removeEventListener("online", onOnline));

    // The service worker answers a Background Sync by asking each window to
    // flush. Without a session the watch above flushes after login.
    const onWorkerMessage = (event) => {
      if (event.data?.type === "outbox.flush" && session.status === "authenticated") flushOutbox();
    };
    const worker = navigator.serviceWorker;
    if (worker) {
      worker.addEventListener("message", onWorkerMessage);
      onBeforeUnmount(() => worker.removeEventListener("message", onWorkerMessage));
    }

    return { session };
  },
});
</script>

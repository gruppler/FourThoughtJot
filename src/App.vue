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
import { watchSessionExpiry } from "src/router/session-redirect.js";
import ICONS from "./icons";

export default defineComponent({
  name: "App",
  setup() {
    const session = useSessionStore();
    const settings = useSettingsStore();
    const $q = useQuasar();

    $q.dark.set(settings.dark);
    watch(() => settings.dark, (val) => $q.dark.set(val));

    $q.iconMapFn = (name) => {
      const icon = ICONS[name];
      if (icon !== undefined) return { icon };
    };

    onBeforeUnmount(watchSessionExpiry(useRouter(), session));
    session.init().catch(() => {});
    settings.load();

    // Covers the session found at start and any later login.
    const outbox = useOutboxStore();
    const flushOutbox = () => outbox.load().then(() => outbox.flush());
    watch(
      () => session.status,
      (status) => {
        if (status === "authenticated") flushOutbox();
      },
      { immediate: true }
    );
    window.addEventListener("online", flushOutbox);
    onBeforeUnmount(() => window.removeEventListener("online", flushOutbox));

    return { session };
  },
});
</script>

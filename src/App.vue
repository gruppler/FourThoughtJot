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
import { useMainStore } from "stores/main";
import { useSessionStore } from "stores/session";
import { watchSessionExpiry } from "src/router/session-redirect.js";
import ICONS from "./icons";

export default defineComponent({
  name: "App",
  setup() {
    const store = useMainStore();
    const session = useSessionStore();
    const $q = useQuasar();

    $q.dark.set(store.dark);
    watch(() => store.dark, (val) => $q.dark.set(val));

    $q.iconMapFn = (name) => {
      const icon = ICONS[name];
      if (icon !== undefined) return { icon };
    };

    onBeforeUnmount(watchSessionExpiry(useRouter(), session));
    session.init().catch(() => {});

    return { session };
  },
});
</script>

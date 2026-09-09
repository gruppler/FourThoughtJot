<template>
  <router-view />
</template>
<script>
import { defineComponent, watch } from "vue";
import { useMainStore } from "stores/main";
import { useQuasar } from "quasar";
import ICONS from "./icons";

export default defineComponent({
  name: "App",
  setup() {
    const store = useMainStore();
    const $q = useQuasar();

    $q.dark.set(store.dark);
    watch(() => store.dark, (val) => $q.dark.set(val));

    $q.iconMapFn = (name) => {
      const icon = ICONS[name];
      if (icon !== undefined) return { icon };
    };

    return {};
  },
});
</script>

<template>
  <undo-toast
    data-test="set-aside"
    :model-value="setAside.last.length > 0"
    :offer="setAside.last"
    :message="t(setAside.everywhere ? 'health.setAside' : 'health.setAsideHere')"
    @undo="undo"
    @update:model-value="(open) => { if (!open) setAside.settle(); }"
  />
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import UndoToast from "components/UndoToast.vue";
import { usePageVisibility } from "src/composables/page-visibility.js";
import { useNurseStore } from "../stores/nurse.js";
import { useSetAsideStore } from "../stores/set-aside.js";

/** Offers to bring back the proposal just put away with "Not now". */
export default defineComponent({
  name: "SetAsideUndo",
  components: { UndoToast },
  setup() {
    const setAside = useSetAsideStore();
    // Leaving takes the offer with it, so nothing waits for this device to come back.
    usePageVisibility({ left: setAside.settle });
    function undo() {
      setAside.undo();
      useNurseStore().loadProposals();
    }
    return { t: useI18n().t, setAside, undo };
  },
});
</script>

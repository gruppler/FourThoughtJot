<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-skeleton v-if="!settings && !failed" type="rect" height="120px" />

    <q-card v-if="warmth" flat bordered data-test="admin-warmth">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Keep {name}'s model loaded", { name: settings.iris_name || 'Iris' }) }}</div>
        <div class="text-caption text-grey-7">{{ t("warmthHelp", { name: settings.iris_name || 'Iris' }) }}</div>
        <template v-if="warmth.model">
          <q-select
            :model-value="warmth.choice"
            data-test="admin-warmth-choice"
            :options="warmthOptions"
            emit-value
            map-options
            outlined
            dense
            :label="warmth.model"
            :loading="busy === 'warmth'"
            @update:model-value="(choice) => save('warmth', { model_keep_alive: choice })"
          />
          <div class="row items-center no-wrap admin-page__row">
            <div data-test="admin-warmth-status" class="col text-body2" :class="{ 'text-grey-7': !warmth.loaded || warmingUp }">{{ warmthStatus }}</div>
            <q-btn
              v-if="warmth.loaded === false || warmingUp"
              data-test="admin-warmth-load"
              outline
              no-caps
              :label="t('Load now')"
              :loading="warmingUp || busy === 'warmth'"
              @click="loadNow"
            />
          </div>
        </template>
        <div v-else data-test="admin-warmth-none" class="text-body2 text-grey-7">{{ t("warmthNotLocal", { name: settings.iris_name || 'Iris' }) }}</div>
      </q-card-section>
    </q-card>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useAdminAction } from "src/composables/admin-action.js";
import AdminStatus from "components/AdminStatus.vue";

export const REFRESH_MS = 5000;
/** How often a model load is checked on, and how long the spinner waits for it. */
export const WARM_POLL_MS = 2000;
export const WARM_WAIT_MS = 10 * 60 * 1000;

/**
 * The node's agent, for administrators: where the node offers it, keeping
 * its local model loaded, and loading it now. It reads again every
 * `REFRESH_MS` while the page is visible.
 */
export default defineComponent({
  name: "AdminIrisPage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const { status, busy, run } = useAdminAction();

    const settings = ref(null);
    const failed = ref("");

    async function load() {
      try {
        settings.value = await useRhizome().nodeSettings();
        failed.value = "";
      } catch (err) {
        failed.value = err?.message || t("This node's settings could not be read.");
      }
    }

    // A refused change shows what the node kept.
    async function save(what, changes) {
      const saved = await run(what, () => useRhizome().saveNodeSettings(changes), { done: t("Saved"), failed: t("Could not save") });
      if (saved) settings.value = saved;
      else await load();
    }

    // Keeping the local model loaded: present on nodes that offer it.
    const warmth = computed(() => settings.value?.model_warmth ?? null);
    const WARMTH_LABELS = {
      default: "Ollama's default: 5 minutes after use",
      "30m": "30 minutes after use",
      "1h": "1 hour after use",
      "4h": "4 hours after use",
      always: "Always",
    };
    const warmthOptions = computed(() =>
      (warmth.value?.choices ?? Object.keys(WARMTH_LABELS)).map((value) => ({ value, label: t(WARMTH_LABELS[value] ?? value) })),
    );
    // A load under way: the node says so while Ollama has not answered it
    // (`loading`); a node too old to say is watched until the model shows as
    // loaded. Either way the page asks again every few seconds meanwhile,
    // and gives up spinning after WARM_WAIT_MS.
    const waitingSince = ref(null);
    const warmingUp = computed(() => {
      const state = warmth.value;
      if (state?.loading === true) return true;
      if (waitingSince.value == null) return false;
      return state?.loading === undefined ? state?.loaded !== true : false;
    });
    let warmTimer = null;
    async function checkWarmth() {
      warmTimer = null;
      if (waitingSince.value != null && Date.now() - waitingSince.value > WARM_WAIT_MS) waitingSince.value = null;
      try {
        settings.value = await useRhizome().nodeSettings();
      } catch {
        // The next look, or the page's own refresh, tries again.
      }
      if (!warmingUp.value) waitingSince.value = null;
    }
    watch(warmingUp, (now) => {
      clearTimeout(warmTimer);
      warmTimer = null;
      if (now) warmTimer = setTimeout(checkWarmth, WARM_POLL_MS);
    });
    // Each answer while still loading asks again.
    watch(settings, () => {
      if (warmingUp.value && !warmTimer) warmTimer = setTimeout(checkWarmth, WARM_POLL_MS);
    });
    async function loadNow() {
      waitingSince.value = Date.now();
      await save("warmth", { model_keep_alive: warmth.value.choice });
      if (!warmingUp.value) waitingSince.value = null;
    }
    const warmthStatus = computed(() => {
      const state = warmth.value;
      if (!state?.model) return "";
      if (warmingUp.value) return t("Loading {model}…", { model: state.model });
      if (state.loaded === null) return t("Ollama is not answering");
      if (!state.loaded) return t("Not loaded: the next answer waits for it to load");
      const until = state.expires_at ? new Date(state.expires_at) : null;
      // Ollama gives a date centuries ahead for a model it keeps loaded.
      if (!until || Number.isNaN(until.getTime()) || until.getTime() - Date.now() > 365 * 24 * 3600 * 1000) {
        return t("Loaded, until Ollama restarts");
      }
      return t("Loaded until {time}", { time: until.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) });
    });

    let timer = null;
    const tick = () => {
      if (document.visibilityState === "visible" && !busy.value) load();
    };
    onMounted(async () => {
      await load();
      timer = setInterval(tick, REFRESH_MS);
    });
    onBeforeUnmount(() => {
      clearInterval(timer);
      clearTimeout(warmTimer);
    });

    return { t, settings, failed, status, busy, warmth, warmthOptions, warmthStatus, warmingUp, loadNow, save };
  },
});
</script>

<style scoped>
.admin-page__row {
  gap: 8px;
}
</style>

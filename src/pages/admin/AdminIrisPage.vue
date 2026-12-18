<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-skeleton v-if="!loaded && !failed" type="rect" height="120px" />

    <q-card v-if="agent" flat bordered data-test="admin-protocol-card">
      <q-card-section class="jot-stack">
        <div class="row no-wrap items-start admin-page__row">
          <q-input
            v-model="goal"
            data-test="admin-goal"
            class="col"
            type="textarea"
            autogrow
            outlined
            dense
            :label="t('Goal')"
          />
          <q-btn
            data-test="admin-goal-save"
            outline
            no-caps
            :label="t('Save')"
            :disable="goal === agent.goal"
            :loading="busy === 'goal'"
            @click="saveAgent('goal', { goal })"
          />
        </div>
        <div class="row items-center no-wrap admin-page__row">
          <div class="col text-subtitle1">{{ t("Protocol") }}</div>
          <div data-test="admin-protocol-version" class="text-caption text-grey-7">{{ t("Version {version}", { version: agent.version }) }}</div>
          <q-btn
            data-test="admin-protocol-save"
            outline
            no-caps
            :label="t('Save')"
            :disable="protocolText === agent.protocol"
            :loading="busy === 'protocol'"
            @click="saveAgent('protocol', { protocol: protocolText })"
          />
        </div>
        <q-input
          v-model="protocolText"
          data-test="admin-protocol"
          type="textarea"
          autogrow
          outlined
          dense
          :aria-label="t('Protocol')"
        />
      </q-card-section>
    </q-card>

    <div v-if="loaded && !failed && !agent && !warmth" data-test="admin-iris-none" class="text-body2 text-grey-7">
      {{ t("irisNothingToSet", { name: settings?.iris_name || 'Iris' }) }}
    </div>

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
 * The node's agent, for administrators: its goal and protocol, where the
 * node offers them; keeping its local model loaded, and loading it now. It
 * reads again every `REFRESH_MS` while the page is visible.
 */
export default defineComponent({
  name: "AdminIrisPage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const { status, busy, run } = useAdminAction();

    const settings = ref(null);
    // Each read's failure, cleared by that read's next good answer.
    const settingsFailed = ref("");
    const agentFailed = ref("");
    const failed = computed(() => settingsFailed.value || agentFailed.value);
    // True once the node has answered both questions, so the page does not
    // claim there is nothing to set while it is still asking.
    const loaded = ref(false);

    // The agent's goal and protocol: null on a node that does not offer them.
    // Each field follows the node until edited, as names do on the Node page.
    const agent = ref(null);
    const goal = ref("");
    const protocolText = ref("");
    function applyAgent(value) {
      const previous = agent.value;
      agent.value = value;
      if (!previous || goal.value === previous.goal) goal.value = value.goal ?? "";
      if (!previous || protocolText.value === previous.protocol) protocolText.value = value.protocol ?? "";
    }
    // A read that started before a save finished must not put back old text.
    let agentSeq = 0;
    async function loadAgent() {
      const seq = ++agentSeq;
      try {
        const value = await useRhizome().protocol();
        if (seq !== agentSeq) return;
        applyAgent(value);
        agentFailed.value = "";
      } catch (err) {
        if (seq !== agentSeq) return;
        // A node without the endpoint has no protocol to show. Any other
        // failure (a dropped connection, a restart) keeps what is on screen,
        // edits included, and says so until the next good read.
        if (err?.status === 404) {
          agent.value = null;
          agentFailed.value = "";
        } else {
          agentFailed.value = err?.message || t("This node's settings could not be read.");
        }
      }
    }
    // A refused save shows what the node kept. The saved field takes the
    // answer; the other keeps any edit unless it was untouched.
    async function saveAgent(what, changes) {
      agentSeq++;
      const saved = await run(what, () => useRhizome().saveProtocol(changes), { done: t("Saved"), failed: t("Could not save") });
      if (!saved) return loadAgent();
      applyAgent(saved);
      if (what === "goal") goal.value = saved.goal ?? "";
      else protocolText.value = saved.protocol ?? "";
    }

    async function load() {
      await Promise.all([loadSettings(), loadAgent()]);
      loaded.value = true;
    }
    async function loadSettings() {
      try {
        settings.value = await useRhizome().nodeSettings();
        settingsFailed.value = "";
      } catch (err) {
        settingsFailed.value = err?.message || t("This node's settings could not be read.");
      }
    }

    // A refused change shows what the node kept.
    async function save(what, changes) {
      const saved = await run(what, () => useRhizome().saveNodeSettings(changes), { done: t("Saved"), failed: t("Could not save") });
      if (saved) settings.value = saved;
      else await loadSettings();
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

    return { t, settings, failed, loaded, agent, goal, protocolText, saveAgent, status, busy, warmth, warmthOptions, warmthStatus, warmingUp, loadNow, save };
  },
});
</script>

<style scoped>
.admin-page__row {
  gap: 8px;
}
</style>

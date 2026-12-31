<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-skeleton v-if="!loaded && !failed" type="rect" height="160px" />

    <div v-if="loaded && unsupported" data-test="admin-models-none" class="text-body2 text-grey-7">
      {{ t("This node offers no model settings.") }}
    </div>

    <template v-if="settings">
      <div class="text-body2 text-grey-7">{{ words.intro }}</div>

      <q-card flat bordered data-test="admin-models-mode">
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ words.runs }}</div>
          <div v-if="!mode" data-test="admin-models-unset" class="text-body2 text-grey-7">{{ t("No mode is chosen yet.") }}</div>
          <q-list>
            <q-item v-for="choice in modes" :key="choice.value" tag="label" :data-test="`admin-models-mode-${choice.value}`" clickable>
              <q-item-section avatar>
                <q-radio :model-value="mode" :val="choice.value" @update:model-value="chooseMode" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ choice.label }}</q-item-label>
                <q-item-label caption>{{ choice.caption }}</q-item-label>
              </q-item-section>
            </q-item>
          </q-list>
          <div v-if="mode === 'api' && !settings.api_keys" data-test="admin-models-keys" class="text-caption text-grey-7">{{ words.keys }}</div>
        </q-card-section>
      </q-card>

      <provider-keys v-if="mode === 'api' && settings.api_keys" :keys="settings.api_keys" :calls="calls" @changed="keysChanged" />

      <q-card v-if="mode === 'subscription'" flat bordered data-test="admin-models-subscription">
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("ChatGPT") }}</div>
          <div v-if="!connections.length" data-test="admin-models-no-connection" class="text-body2 text-grey-7">{{ t("No ChatGPT account is connected.") }}</div>
          <q-list v-else separator>
            <q-item v-for="item in connections" :key="item.id" data-test="admin-models-connection">
              <q-item-section avatar>
                <q-radio
                  :model-value="connection"
                  :val="item.id"
                  :disable="!item.connected"
                  :aria-label="item.label"
                  @update:model-value="chooseConnection"
                />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ item.label }}</q-item-label>
                <q-item-label caption data-test="admin-models-connection-state">{{ connectionState(item) }}</q-item-label>
                <div v-if="item.user_code" data-test="admin-models-code" class="q-mt-sm">
                  <div class="text-body2">{{ t("Enter this code on OpenAI's page:") }}</div>
                  <div class="text-h6 model-settings__code">{{ item.user_code }}</div>
                  <a :href="item.url" target="_blank" rel="noopener noreferrer" data-test="admin-models-code-link">{{ t("Open OpenAI's page") }}</a>
                </div>
              </q-item-section>
              <q-item-section v-if="item.connected || item.pending" side>
                <q-btn
                  class="jot-h44"
                  data-test="admin-models-disconnect"
                  flat
                  no-caps
                  :label="item.pending ? t('Cancel') : t('Disconnect')"
                  :loading="busy === `disconnect:${item.id}`"
                  @click="disconnect(item)"
                />
              </q-item-section>
            </q-item>
          </q-list>
          <div class="row q-gutter-sm">
            <q-btn
              class="jot-h44"
              data-test="admin-models-connect"
              outline
              no-caps
              :label="t('Connect ChatGPT')"
              :loading="busy === 'connect'"
              @click="connect('device')"
            />
            <q-btn
              class="jot-h44"
              v-if="settings.browser_signin_available"
              data-test="admin-models-connect-browser"
              flat
              no-caps
              :label="t('Sign in with the browser')"
              :loading="busy === 'connect-browser'"
              @click="connect('browser')"
            />
          </div>
        </q-card-section>
      </q-card>

      <q-card v-if="mode" flat bordered data-test="admin-models-models">
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("Models") }}</div>
          <div v-if="modelsFailed" data-test="admin-models-models-error" class="text-body2 text-negative">{{ modelsFailed }}</div>
          <div v-else-if="mode === 'subscription' && !connection" class="text-body2 text-grey-7">{{ t("Connect ChatGPT to choose its models.") }}</div>
          <template v-else>
            <q-select
              v-model="model"
              data-test="admin-models-chat"
              :options="chatOptions"
              emit-value
              map-options
              outlined
              dense
              :loading="modelsLoading"
              :label="t('Chat model')"
              :hint="words.chatHint"
            >
              <template #no-option>
                <q-item>
                  <q-item-section class="text-grey-7">{{ modelsLoading ? t("Loading models…") : t("No models are available.") }}</q-item-section>
                </q-item>
              </template>
            </q-select>
            <q-select
              v-model="helper"
              data-test="admin-models-helper"
              :options="helperOptions"
              emit-value
              map-options
              outlined
              dense
              :loading="modelsLoading"
              :label="t('Helper model')"
              :hint="t('helperModelHint')"
            >
              <template #no-option>
                <q-item>
                  <q-item-section class="text-grey-7">{{ modelsLoading ? t("Loading models…") : t("No models are available.") }}</q-item-section>
                </q-item>
              </template>
            </q-select>
          </template>
        </q-card-section>
      </q-card>

      <q-banner v-if="mode && excluded.length" data-test="admin-models-excluded" rounded class="model-settings__warning">
        {{ words.excluded(excludedNames, excluded.length) }}
        <template #action>
          <q-btn class="jot-h44" data-test="admin-models-people" flat no-caps :label="t('Open People')" to="/admin/people" />
        </template>
      </q-banner>

      <div class="row justify-end">
        <q-btn
          class="jot-h44"
          data-test="admin-models-save"
          color="primary"
          text-color="on-primary"
          unelevated
          no-caps
          :label="t('Save')"
          :disable="!canSave"
          :loading="busy === 'save'"
          @click="save"
        />
      </div>
    </template>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useAdminAction } from "src/composables/admin-action.js";
import AdminStatus from "components/AdminStatus.vue";
import ProviderKeys from "components/ProviderKeys.vue";

/** How often the settings are read while a ChatGPT sign-in waits. */
export const SIGNIN_POLL_MS = 3000;

/** The grant each mode needs, as Rhizome's MODEL_GRANTS. */
export const MODE_GRANTS = { api: "use_paid_models", subscription: "use_subscription_models", local: "use_local_models" };

const PROVIDER = "chatgpt";

/**
 * How an application's agents (Iris, or Health's) run for everyone on the
 * node, for administrators: paid API models, a ChatGPT subscription, or local
 * models, and which chat and helper models. A person whose grants do not cover
 * the chosen mode cannot use them, so they are named before the change is saved.
 */
export default defineComponent({
  name: "ModelSettings",
  components: { AdminStatus, ProviderKeys },
  props: {
    // The application's `inferenceCalls`.
    calls: { type: Object, required: true },
    // What is said of its agents: `{ intro, runs, keys, chatHint, excluded(names, count) }`.
    words: { type: Object, required: true },
  },
  emits: ["saved"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const { status, busy, say, run } = useAdminAction();

    // The node's answer; null before it, or on a node without the API.
    const settings = ref(null);
    const failed = ref("");
    const loaded = ref(false);
    const unsupported = ref(false);

    // The form. Until edited, it follows what the node has saved.
    const mode = ref(null);
    const connection = ref(null);
    const model = ref(null);
    const helper = ref(null);
    const edited = ref(false);

    const modes = computed(() => [
      { value: "local", label: t("Local models"), caption: t("localModeHelp") },
      { value: "subscription", label: t("ChatGPT subscription"), caption: t("subscriptionModeHelp") },
      { value: "api", label: t("Paid API"), caption: t("apiModeHelp") },
    ]);

    const provider = computed(() => settings.value?.providers?.find((p) => p.id === PROVIDER) ?? null);
    const connections = computed(() => provider.value?.connections ?? []);
    const waiting = computed(() => connections.value.some((c) => c.pending));

    /** The saved choice, as the form shows it. */
    function savedForm(value) {
      const saved = value.mode === "legacy" ? null : value.mode;
      const profile = value.profiles?.[value.selected_profile] ?? {};
      return {
        mode: saved,
        connection: saved === "subscription" ? profile.connection ?? null : null,
        model: profile.model ?? null,
        helper: profile.helper_model || profile.model || null,
      };
    }

    function applySettings(value, { reset = false } = {}) {
      settings.value = value;
      if (reset) edited.value = false;
      if (edited.value) return;
      const form = savedForm(value);
      mode.value = form.mode;
      connection.value = form.connection ?? firstConnected();
      model.value = form.model;
      helper.value = form.helper;
    }

    function firstConnected() {
      return connections.value.find((c) => c.connected)?.id ?? null;
    }

    // A read that started before a newer one, or before a save, must not put back older settings.
    let seq = 0;
    async function load() {
      const mine = ++seq;
      try {
        const value = await props.calls.inferenceSettings();
        if (mine !== seq) return;
        applySettings(value);
        failed.value = "";
      } catch (err) {
        if (mine !== seq) return;
        if (err?.status === 404) {
          unsupported.value = true;
          settings.value = null;
        } else {
          failed.value = err?.message || t("Model settings could not be read.");
        }
      } finally {
        if (mine === seq) loaded.value = true;
      }
    }

    // The chosen mode's models.
    const models = ref([]);
    const modelsFailed = ref("");
    const modelsLoading = ref(false);
    let modelsSeq = 0;
    async function loadModels() {
      const mine = ++modelsSeq;
      models.value = [];
      modelsFailed.value = "";
      if (!mode.value || (mode.value === "subscription" && !connection.value)) return;
      modelsLoading.value = true;
      try {
        const query = mode.value === "subscription" ? { provider: PROVIDER, connection: connection.value } : {};
        const { models: list } = await props.calls.inferenceModels(mode.value, query);
        if (mine !== modelsSeq) return;
        models.value = Array.isArray(list) ? list : [];
        // A model the mode no longer offers gives way to the first that can chat.
        const ids = new Set(models.value.map((m) => m.id));
        if (!ids.has(model.value)) model.value = models.value.find((m) => m.tools)?.id ?? null;
        if (!ids.has(helper.value)) helper.value = model.value;
      } catch (err) {
        if (mine !== modelsSeq) return;
        modelsFailed.value = err?.message || t("Models could not be read.");
      } finally {
        if (mine === modelsSeq) modelsLoading.value = false;
      }
    }
    watch([mode, connection], loadModels);

    const chatOptions = computed(() => models.value.map((m) => ({
      label: m.tools ? m.name || m.id : t("{model} (can't use tools)", { model: m.name || m.id }),
      value: m.id,
      disable: !m.tools,
    })));
    const helperOptions = computed(() => models.value.map((m) => ({ label: m.name || m.id, value: m.id })));

    function chooseMode(value) {
      edited.value = true;
      mode.value = value;
      if (value === "subscription" && !connection.value) connection.value = firstConnected();
    }
    function chooseConnection(value) {
      edited.value = true;
      connection.value = value;
    }
    watch([model, helper], () => {
      // A change the page made itself (following the node) is not an edit.
      if (!modelsLoading.value && settings.value) {
        const form = savedForm(settings.value);
        if (model.value !== form.model || helper.value !== form.helper) edited.value = true;
      }
    });

    // Active accounts the chosen mode leaves without Iris. An administrator may use every mode.
    const people = ref([]);
    async function loadPeople() {
      try {
        const { accounts } = await useRhizome().adminSpeakers();
        people.value = Array.isArray(accounts) ? accounts : [];
      } catch {
        people.value = [];
      }
    }
    const excluded = computed(() => {
      const grant = MODE_GRANTS[mode.value];
      if (!grant) return [];
      return people.value.filter((p) => p.authority !== "admin" && (p.account?.status ?? "active") === "active" && !p.access?.[grant]);
    });
    const excludedNames = computed(() => {
      const names = excluded.value.map((p) => p.speaker?.display_name || p.account?.login_name || "");
      return new Intl.ListFormat(undefined, { style: "long", type: "conjunction" }).format(names);
    });

    const unchanged = computed(() => {
      const form = savedForm(settings.value);
      return form.mode === mode.value && form.model === model.value && form.helper === helper.value &&
        (mode.value !== "subscription" || form.connection === connection.value);
    });
    const canSave = computed(() => Boolean(mode.value && model.value && helper.value && !modelsLoading.value && !unchanged.value &&
      (mode.value !== "subscription" || connection.value)));

    async function save() {
      const body = {
        mode: mode.value,
        model: model.value,
        helper_model: helper.value,
        revision: settings.value.revision,
        ...(mode.value === "subscription" ? { provider: PROVIDER, connection: connection.value } : {}),
      };
      seq++;
      busy.value = "save";
      try {
        applySettings(await props.calls.saveInferenceSettings(body), { reset: true });
        say(t("Saved"));
        emit("saved");
      } catch (err) {
        if (err?.status === 409) {
          say(t("The model settings changed elsewhere. This page now shows them."), true);
          edited.value = false;
          await load();
        } else {
          say(err?.message || t("The model settings could not be saved."), true);
        }
      } finally {
        busy.value = null;
      }
    }

    // Another key can bring other models. What is being chosen stays.
    async function keysChanged(value) {
      seq++;
      applySettings(value);
      await loadModels();
      emit("saved");
    }

    async function connect(method) {
      const result = await run(method === "browser" ? "connect-browser" : "connect", () => props.calls.connectSubscription(PROVIDER, method), {
        failed: t("ChatGPT could not be connected."),
      });
      if (!result) return;
      // Browser sign-in happens on OpenAI's site, in a window of its own.
      if (method === "browser" && result.url) window.open(result.url, "_blank", "noopener,noreferrer");
      await load();
    }

    async function disconnect(item) {
      const result = await run(`disconnect:${item.id}`, () => props.calls.disconnectSubscription(PROVIDER, item.id), {
        failed: t("ChatGPT could not be disconnected."),
      });
      if (!result) return;
      say(result.message || t("Disconnected"));
      if (connection.value === item.id) connection.value = null;
      await load();
    }

    function connectionState(item) {
      if (item.pending) return t("Waiting for sign-in");
      if (item.connected) return t("Connected");
      return item.message || t("Not connected");
    }

    // While a sign-in waits, the node learns of its end only when asked.
    let timer = null;
    watch(waiting, (now) => {
      clearInterval(timer);
      timer = now ? setInterval(load, SIGNIN_POLL_MS) : null;
      if (!now && !connection.value) connection.value = firstConnected();
    });

    onMounted(async () => {
      await load();
      loadPeople();
      loadModels();
    });
    onBeforeUnmount(() => clearInterval(timer));

    return {
      t, status, busy, settings, failed, loaded, unsupported,
      mode, connection, model, helper, modes, connections,
      models, modelsFailed, modelsLoading, chatOptions, helperOptions,
      excluded, excludedNames, canSave,
      chooseMode, chooseConnection, save, keysChanged, connect, disconnect, connectionState,
    };
  },
});
</script>

<style scoped>
.model-settings__code {
  font-family: monospace;
  letter-spacing: 0.1em;
}
.model-settings__warning {
  background: var(--jot-surface);
  border: 1px solid var(--q-warning);
}
</style>

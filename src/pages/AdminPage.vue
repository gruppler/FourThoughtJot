<template>
  <q-page class="admin-page q-pa-md jot-stack">
    <div class="text-h5">{{ t("Node administration") }}</div>

    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <div
      v-if="status"
      data-test="admin-status"
      role="status"
      class="text-body2"
      :class="status.error ? 'text-negative' : 'text-positive'"
    >
      {{ status.text }}
    </div>

    <q-card flat bordered data-test="admin-node">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("This node") }}</div>
        <q-skeleton v-if="!settings" type="QInput" />
        <template v-else>
          <div class="row no-wrap items-start admin-page__row">
            <q-input
              v-model="nodeName"
              data-test="admin-node-name"
              class="col"
              outlined
              dense
              maxlength="80"
              :label="t('Node name')"
            />
            <q-btn
              data-test="admin-node-name-save"
              outline
              no-caps
              :label="t('Save')"
              :disable="!nodeName.trim() || nodeName.trim() === settings.name"
              :loading="saving === 'name'"
              @click="save('name', { name: nodeName.trim() })"
            />
          </div>
          <div class="row no-wrap items-start admin-page__row">
            <q-input
              v-model="irisName"
              data-test="admin-iris-name"
              class="col"
              outlined
              dense
              maxlength="80"
              :label="t('Iris name')"
            />
            <q-btn
              data-test="admin-iris-name-save"
              outline
              no-caps
              :label="t('Save')"
              :disable="!irisName.trim() || irisName.trim() === settings.iris_name"
              :loading="saving === 'iris'"
              @click="save('iris', { iris_name: irisName.trim() })"
            />
          </div>
          <q-toggle
            data-test="admin-sharing"
            :model-value="Boolean(settings.broadcasting)"
            :label="settings.broadcasting ? t('Sharing on') : t('Sharing off')"
            :disable="saving === 'sharing'"
            @update:model-value="(on) => save('sharing', { broadcasting: on })"
          />
          <div class="text-caption text-grey-7">
            {{ settings.broadcasting ? t("Approved peers can read this node's local and global thoughts.") : t("Approved peers cannot read this node.") }}
          </div>
          <div v-if="settings.addresses?.length" data-test="admin-address" class="text-caption text-grey-7 jot-selectable">
            {{ t("Connection address") }}: {{ settings.addresses[0].replace(/^https:\/\//, "") }}
          </div>
        </template>
      </q-card-section>
    </q-card>

    <q-card flat bordered data-test="admin-requests">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Connection requests") }}</div>
        <div v-if="requests && !requests.length" data-test="admin-requests-empty" class="text-caption text-grey-7">
          {{ t("No node is asking to connect.") }}
        </div>
        <q-list v-else-if="requests" separator>
          <q-item
            v-for="request in requests"
            :key="request.node_id"
            data-test="admin-request"
            :class="{ 'admin-page__highlight': request.node_id === route.query.request }"
          >
            <q-item-section>
              <q-item-label class="text-weight-medium">{{ request.name || t("Rhizome node") }}</q-item-label>
              <q-item-label caption class="jot-selectable">{{ request.address }}</q-item-label>
              <q-item-label caption>{{ t("Fingerprint") }} {{ request.fingerprint }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <div class="row no-wrap admin-page__actions">
                <q-btn
                  data-test="admin-request-reject"
                  flat
                  no-caps
                  :label="t('Reject')"
                  :disable="Boolean(deciding)"
                  :loading="deciding === `${request.node_id}:reject`"
                  @click="decide(request, false)"
                />
                <q-btn
                  data-test="admin-request-approve"
                  unelevated
                  no-caps
                  color="primary"
                  text-color="on-primary"
                  :label="t('Approve')"
                  :disable="Boolean(deciding)"
                  :loading="deciding === `${request.node_id}:approve`"
                  @click="decide(request, true)"
                />
              </div>
            </q-item-section>
          </q-item>
        </q-list>
        <q-skeleton v-else type="text" />
      </q-card-section>
    </q-card>

    <q-card flat bordered data-test="admin-peers">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Connected nodes") }}</div>
        <div v-if="peers && !peers.length" data-test="admin-peers-empty" class="text-caption text-grey-7">
          {{ t("No nodes are connected.") }}
        </div>
        <q-list v-else-if="peers" separator>
          <q-item v-for="peer in peers" :key="peer.node_id" data-test="admin-peer">
            <q-item-section>
              <q-item-label class="text-weight-medium">{{ peer.name || t("Rhizome node") }}</q-item-label>
              <q-item-label caption class="jot-selectable">{{ peer.address }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-btn
                data-test="admin-peer-disconnect"
                flat
                no-caps
                color="negative"
                :label="t('Disconnect')"
                @click="disconnecting = peer"
              />
            </q-item-section>
          </q-item>
        </q-list>
        <q-skeleton v-else type="text" />
      </q-card-section>
    </q-card>

    <q-card v-if="feed" flat bordered data-test="admin-feed">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Live feed listeners") }}</div>
        <div class="text-caption text-grey-7">
          {{ t("Open pages listen here for new thoughts instead of checking every 30 seconds. Each holds one of the server's threads while it waits; pages past the limit, or past four for one account, go back to checking.") }}
        </div>
        <div data-test="admin-feed-usage" class="text-body2">
          {{ t("feedUsage", { listening: feed.listening, limit: feed.limit, accounts: feed.accounts }, feed.accounts) }}
        </div>
        <div class="text-caption text-grey-7">
          {{ t("feedHistory", { peak: feed.peak, refused: feed.refused }) }}<template v-if="feed.threads">
            · {{ t("{threads} server threads", { threads: feed.threads }) }}</template>
        </div>
        <q-banner v-if="feedWarning" data-test="admin-feed-warning" dense rounded :class="feed.refused ? 'bg-negative text-white' : 'bg-warning'">
          {{ feedWarning }}
        </q-banner>
        <div class="row no-wrap items-start admin-page__row">
          <q-input
            v-model.number="feedLimit"
            data-test="admin-feed-limit"
            class="col"
            type="number"
            outlined
            dense
            min="0"
            :max="feedMax"
            :label="t('Listener limit')"
            :hint="feedMax != null ? t('At most {max} with this server\'s threads', { max: feedMax }) : ''"
          />
          <q-btn
            data-test="admin-feed-limit-save"
            outline
            no-caps
            :label="t('Save')"
            :disable="!Number.isInteger(feedLimit) || feedLimit === feed.limit"
            :loading="saving === 'feed'"
            @click="save('feed', { feed_listeners: feedLimit })"
          />
        </div>
      </q-card-section>
    </q-card>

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
            :loading="saving === 'warmth'"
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
              :loading="warmingUp || saving === 'warmth'"
              @click="loadNow"
            />
          </div>
        </template>
        <div v-else data-test="admin-warmth-none" class="text-body2 text-grey-7">{{ t("warmthNotLocal", { name: settings.iris_name || 'Iris' }) }}</div>
      </q-card-section>
    </q-card>

    <q-dialog :model-value="Boolean(disconnecting)" @update:model-value="(open) => open || (disconnecting = null)">
      <q-card data-test="admin-disconnect-confirm" style="min-width: min(360px, 90vw)">
        <q-card-section class="text-subtitle1">
          {{ t("Disconnect {name}?", { name: disconnecting?.name || t("Rhizome node") }) }}
        </q-card-section>
        <q-card-section class="q-pt-none text-body2">
          {{ t("It will no longer read this node's thoughts, nor this node its. Connecting again takes a new request.") }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps :label="t('Cancel')" />
          <q-btn
            data-test="admin-disconnect-confirm-yes"
            unelevated
            no-caps
            color="negative"
            :label="t('Disconnect')"
            :loading="saving === 'disconnect'"
            @click="disconnect"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useRhizome } from "src/services/rhizome/index.js";
import { useNotificationsStore } from "stores/notifications";

export const REFRESH_MS = 5000;
/** How often a model load is checked on, and how long the spinner waits for it. */
export const WARM_POLL_MS = 2000;
export const WARM_WAIT_MS = 10 * 60 * 1000;

/**
 * The node's administration, for administrators: its name, its Iris's name
 * and whether it shares with approved peers; the nodes asking to connect
 * (Approve or Reject; `?request=` marks one, as a notification links it);
 * the connected nodes (Disconnect, after asking); and, where the node
 * reports them, its live feed listeners and their limit. It reads again
 * every `REFRESH_MS` while the page is visible; `?notification=` marks that
 * notification read.
 */
export default defineComponent({
  name: "AdminPage",
  setup() {
    const { t } = useI18n();
    const route = useRoute();
    const notifications = useNotificationsStore();

    const settings = ref(null);
    const requests = ref(null);
    const peers = ref(null);
    const failed = ref("");
    const saving = ref(null);
    const deciding = ref(null);
    const disconnecting = ref(null);
    const nodeName = ref("");
    const irisName = ref("");
    const feedLimit = ref(null);
    // What the last change came to, shown above the cards.
    const status = ref(null);
    let statusTimer = null;
    function say(text, error = false) {
      clearTimeout(statusTimer);
      status.value = { text, error };
      if (!error) statusTimer = setTimeout(() => (status.value = null), 4000);
    }

    // Inputs follow the node until edited.
    function applySettings(value) {
      const previous = settings.value;
      settings.value = value;
      if (!previous || nodeName.value === previous.name) nodeName.value = value.name ?? "";
      if (!previous || irisName.value === previous.iris_name) irisName.value = value.iris_name ?? "";
      if (value.feed && (!previous?.feed || feedLimit.value === previous.feed.limit)) feedLimit.value = value.feed.limit;
    }

    async function load() {
      const rhizome = useRhizome();
      try {
        const [nodeSettings, pairing, connected] = await Promise.all([
          rhizome.nodeSettings(),
          rhizome.pairRequests(),
          rhizome.peers(),
        ]);
        applySettings(nodeSettings);
        requests.value = pairing.incoming ?? [];
        peers.value = connected.peers ?? [];
        failed.value = "";
      } catch (err) {
        failed.value = err?.message || t("This node's settings could not be read.");
      }
    }

    async function save(what, changes) {
      saving.value = what;
      try {
        applySettings(await useRhizome().saveNodeSettings(changes));
        say(t("Saved"));
      } catch (err) {
        say(err?.message || t("Could not save"), true);
        await load();
      } finally {
        saving.value = null;
      }
    }

    async function decide(request, approve) {
      deciding.value = `${request.node_id}:${approve ? "approve" : "reject"}`;
      try {
        const result = await useRhizome().decidePairRequest(request.node_id, approve);
        say(result?.warning || (approve ? t("{name} is connected", { name: request.name }) : t("Request rejected")));
      } catch (err) {
        say(err?.message || t("Could not decide the request"), true);
      } finally {
        deciding.value = null;
        notifications.refresh();
        await load();
      }
    }

    async function disconnect() {
      const peer = disconnecting.value;
      saving.value = "disconnect";
      try {
        await useRhizome().disconnectPeer(peer.node_id);
        disconnecting.value = null;
      } catch (err) {
        say(err?.message || t("Could not disconnect"), true);
      } finally {
        saving.value = null;
        await load();
      }
    }

    const feed = computed(() => settings.value?.feed ?? null);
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
        applySettings(await useRhizome().nodeSettings());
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
    const feedMax = computed(() =>
      feed.value?.threads != null ? Math.max(0, feed.value.threads - feed.value.reserved_threads) : null);
    const feedWarning = computed(() => {
      const value = feed.value;
      if (!value) return "";
      if (value.refused > 0) return t("Pages have been turned away. Raise the limit if the server has threads to spare.");
      if (value.limit > 0 && value.peak >= Math.ceil(value.limit * 0.8)) return t("Use has come near the limit.");
      return "";
    });

    let timer = null;
    const tick = () => {
      if (document.visibilityState === "visible" && !saving.value && !deciding.value) load();
    };
    onMounted(async () => {
      await load();
      timer = setInterval(tick, REFRESH_MS);
      const marked = route.query.notification;
      if (marked) {
        const item = notifications.incoming.find((i) => i.id === marked) ?? { id: marked, direction: "in" };
        notifications.setStatus(item, "read");
      }
    });
    onBeforeUnmount(() => {
      clearInterval(timer);
      clearTimeout(statusTimer);
      clearTimeout(warmTimer);
    });

    return {
      t, route, settings, requests, peers, failed, status, saving, deciding, disconnecting, nodeName, irisName,
      feed, feedLimit, feedMax, feedWarning, warmth, warmthOptions, warmthStatus, warmingUp, loadNow, save, decide, disconnect,
    };
  },
});
</script>

<style scoped>
.admin-page {
  max-width: 560px;
  margin: 0 auto;
}
.admin-page__row {
  gap: 8px;
}
.admin-page__actions {
  gap: 4px;
}
.admin-page__highlight {
  background: rgba(var(--jot-primary-rgb, 25, 118, 210), 0.1); /* translucent-ok: on the requests card */
  border-radius: 6px;
}
</style>

<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-card flat bordered data-test="admin-sharing-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Sharing") }}</div>
        <q-skeleton v-if="!settings" type="QToggle" />
        <template v-else>
          <q-toggle
            data-test="admin-sharing"
            :model-value="Boolean(settings.broadcasting)"
            :label="settings.broadcasting ? t('Sharing on') : t('Sharing off')"
            :disable="busy === 'sharing'"
            @update:model-value="(on) => save('sharing', { broadcasting: on })"
          />
          <div class="text-caption text-grey-7">
            {{ settings.broadcasting ? t("Approved peers can read this node's local and global thoughts.") : t("Approved peers cannot read this node.") }}
          </div>
        </template>
      </q-card-section>
    </q-card>

    <q-card flat bordered data-test="admin-connect-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Connect to a node") }}</div>
        <q-input
          v-model="address"
          data-test="admin-connect-address"
          dense
          outlined
          type="url"
          :label="t('Node address')"
          :hint="t('Ask its administrator for the address, e.g. https://example.org:4445')"
          :disable="busy === 'connect'"
          @keyup.enter="connect"
        />
        <div class="row justify-end">
          <q-btn
            data-test="admin-connect"
            unelevated
            no-caps
            color="primary"
            text-color="on-primary"
            :label="t('Connect')"
            :disable="!address.trim()"
            :loading="busy === 'connect'"
            @click="connect"
          />
        </div>
        <template v-if="outgoing?.length">
          <div class="text-subtitle2">{{ t("Waiting for them") }}</div>
          <q-list separator>
            <q-item v-for="sent in outgoing" :key="sent.node_id" data-test="admin-outgoing">
              <q-item-section>
                <q-item-label class="text-weight-medium">{{ sent.name || t("Rhizome node") }}</q-item-label>
                <q-item-label caption class="jot-selectable">{{ sent.address }}</q-item-label>
                <q-item-label caption>{{ t("Fingerprint") }} {{ sent.fingerprint }}</q-item-label>
              </q-item-section>
            </q-item>
          </q-list>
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
              <div class="row no-wrap admin-page__actions">
                <q-btn
                  data-test="admin-peer-thoughts"
                  flat
                  no-caps
                  :label="t('Show its thoughts')"
                  :to="{ path: '/', query: { peer: peer.node_id } }"
                />
                <q-btn
                  data-test="admin-peer-disconnect"
                  flat
                  no-caps
                  color="negative"
                  :label="t('Disconnect')"
                  @click="disconnecting = peer"
                />
              </div>
            </q-item-section>
          </q-item>
        </q-list>
        <q-skeleton v-else type="text" />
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
            :loading="busy === 'disconnect'"
            @click="disconnect"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useRhizome } from "src/services/rhizome/index.js";
import { useNotificationsStore } from "stores/notifications";
import { useAdminStore } from "stores/admin";
import { useAdminAction } from "src/composables/admin-action.js";
import AdminStatus from "components/AdminStatus.vue";

export const REFRESH_MS = 5000;

/**
 * This node among others, for administrators: whether it shares with
 * approved peers; connecting to a node by its address (and the requests
 * still waiting on it); the nodes asking to connect (Approve or Reject;
 * `?request=` marks one, as a notification links it); and the connected
 * nodes (Disconnect, after asking). It reads again every `REFRESH_MS` while
 * the page is visible.
 */
export default defineComponent({
  name: "AdminNetworkPage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const route = useRoute();
    const notifications = useNotificationsStore();
    const admin = useAdminStore();
    const { status, busy, say, run } = useAdminAction();

    const settings = ref(null);
    const requests = ref(null);
    const peers = ref(null);
    const outgoing = ref(null);
    const address = ref("");
    const failed = ref("");
    const disconnecting = ref(null);

    async function load() {
      const rhizome = useRhizome();
      try {
        const [nodeSettings, pairing, connected] = await Promise.all([
          rhizome.nodeSettings(),
          rhizome.pairRequests(),
          rhizome.peers(),
        ]);
        settings.value = nodeSettings;
        requests.value = pairing.incoming ?? [];
        // The Network badge counts what this list shows, so every read here,
        // the 5s one included, keeps it right.
        admin.requests = requests.value.length;
        outgoing.value = pairing.outgoing ?? [];
        peers.value = connected.peers ?? [];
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

    // The request being decided, as `<node>:approve` or `<node>:reject`.
    const deciding = computed(() => (/:(approve|reject)$/.test(busy.value ?? "") ? busy.value : null));
    async function decide(request, approve) {
      const result = await run(
        `${request.node_id}:${approve ? "approve" : "reject"}`,
        async () => (await useRhizome().decidePairRequest(request.node_id, approve)) ?? {},
        { failed: t("Could not decide the request") },
      );
      if (result) say(result.warning || (approve ? t("{name} is connected", { name: request.name }) : t("Request rejected")));
      notifications.refresh();
      // A decided request stays among the notifications, marked done, so the
      // shell's watch on their count would not read the badges again.
      admin.refresh();
      await load();
    }

    // The address stays when the node cannot be asked, so it can be fixed.
    async function connect() {
      const wanted = address.value.trim();
      if (!wanted || busy.value) return;
      const sent = await run("connect", () => useRhizome().connectPeer(wanted), { failed: t("Could not ask that node to connect") });
      if (sent) {
        say(t("Request sent to {name}. Fingerprint {fingerprint}", { name: sent.request?.name || wanted, fingerprint: sent.fingerprint }));
        address.value = "";
        await load();
      }
    }

    async function disconnect() {
      const peer = disconnecting.value;
      await run("disconnect", async () => {
        await useRhizome().disconnectPeer(peer.node_id);
        disconnecting.value = null;
      }, { failed: t("Could not disconnect") });
      await load();
    }

    let timer = null;
    const tick = () => {
      if (document.visibilityState === "visible" && !busy.value) load();
    };
    onMounted(async () => {
      await load();
      timer = setInterval(tick, REFRESH_MS);
    });
    onBeforeUnmount(() => clearInterval(timer));

    return { t, route, settings, requests, peers, outgoing, address, failed, status, busy, deciding, disconnecting, save, decide, connect, disconnect };
  },
});
</script>

<style scoped>
.admin-page__actions {
  gap: 4px;
}
.admin-page__highlight {
  background: rgba(var(--jot-primary-rgb, 25, 118, 210), 0.1); /* translucent-ok: on the requests card */
  border-radius: 6px;
}
</style>

<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="pageStatus" />

    <q-skeleton v-if="!groups && !failed" type="rect" height="120px" />
    <div v-else-if="groups && empty" data-test="approvals-empty" class="text-body2 text-grey-7">
      {{ t("Nothing waits for you") }}
    </div>

    <q-card v-if="groups?.requests.length" flat bordered data-test="approvals-requests">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Speakers to keep") }}</div>
        <q-list separator>
          <q-item v-for="request in groups.requests" :key="request.key" data-test="approvals-request" :data-key="request.key">
            <!-- The buttons go under the text, as in To decide, so a long name has the row's width on a phone. -->
            <q-item-section class="jot-stack">
              <div>
                <q-item-label class="text-weight-medium">{{ request.source.name }} · {{ nodeName(request.source.node_id) }}</q-item-label>
                <q-item-label caption>{{ t("Approve retaining this speaker's contributions locally. This does not create a login.") }}</q-item-label>
              </div>
              <admin-status :status="statusOf(`source:${request.key}`)" />
              <div class="row justify-end approvals-page__actions">
                <q-btn
                  data-test="approvals-decline"
                  flat
                  no-caps
                  :label="t('Decline')"
                  :disable="locked"
                  :loading="busy === `source:${request.key}:decline`"
                  @click="decideSource(request, false)"
                />
                <q-btn
                  data-test="approvals-approve"
                  unelevated
                  no-caps
                  color="primary"
                  text-color="on-primary"
                  :label="t('Approve')"
                  :disable="locked"
                  :loading="busy === `source:${request.key}:approve`"
                  @click="decideSource(request, true)"
                />
              </div>
            </q-item-section>
          </q-item>
        </q-list>
      </q-card-section>
    </q-card>

    <q-card v-if="groups?.decide.length" flat bordered data-test="approvals-decide-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("To decide") }}</div>
        <q-list separator>
          <q-item v-for="exchange in groups.decide" :key="exchange.id" data-test="approvals-decide" :data-id="exchange.id">
            <q-item-section class="jot-stack">
              <div>
                <q-item-label class="text-weight-medium">{{ title(exchange) }}</q-item-label>
                <q-item-label class="text-body2">{{ summary(exchange) }}</q-item-label>
                <q-item-label caption>{{ identityText(exchange) || t("Confirm who these speakers represent locally. This does not create a login.") }}</q-item-label>
              </div>
              <template v-if="!identityText(exchange)">
                <q-select
                  v-for="source in unrecognized(exchange)"
                  :key="source.key"
                  :data-test="`approvals-source-${source.key}`"
                  dense
                  outlined
                  emit-value
                  map-options
                  :label="`${source.name} · ${sourceNode(exchange, source)}`"
                  :options="speakerOptions"
                  :model-value="choices[exchange.id]?.[source.key] ?? ''"
                  :disable="locked"
                  @update:model-value="(id) => choose(exchange, source, id)"
                />
                <div v-if="exchange.action === 'claim' && candidatesFailed" data-test="approvals-candidates-error" role="status" class="text-body2 text-negative">
                  {{ candidatesFailed }}
                </div>
                <admin-status :status="statusOf(`exchange:${exchange.id}`)" />
                <div class="row justify-end approvals-page__actions">
                  <q-btn
                    data-test="approvals-decline"
                    flat
                    no-caps
                    :label="t('Decline')"
                    :disable="locked"
                    :loading="busy === `exchange:${exchange.id}:decline`"
                    @click="decideExchange(exchange, false)"
                  />
                  <q-btn
                    data-test="approvals-approve"
                    unelevated
                    no-caps
                    color="primary"
                    text-color="on-primary"
                    :label="t('Approve')"
                    :disable="locked || (exchange.action === 'claim' && Boolean(candidatesFailed))"
                    :loading="busy === `exchange:${exchange.id}:approve`"
                    @click="decideExchange(exchange, true)"
                  />
                </div>
              </template>
            </q-item-section>
          </q-item>
        </q-list>
      </q-card-section>
    </q-card>

    <q-card v-if="groups?.waiting.length" flat bordered data-test="approvals-waiting-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Waiting on the other node") }}</div>
        <q-list separator>
          <q-item v-for="exchange in groups.waiting" :key="exchange.id" data-test="approvals-waiting" :data-id="exchange.id">
            <q-item-section>
              <q-item-label class="text-weight-medium">{{ title(exchange) }}</q-item-label>
              <q-item-label class="text-body2">{{ summary(exchange) }}</q-item-label>
              <q-item-label caption>{{ identityText(exchange) || waitingText(exchange) }}</q-item-label>
            </q-item-section>
          </q-item>
        </q-list>
      </q-card-section>
    </q-card>

    <q-card v-if="groups?.retention.length" flat bordered data-test="approvals-retention-card">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("References not saved") }}</div>
        <q-list separator>
          <q-item v-for="job in groups.retention" :key="job.id" data-test="approvals-retention" :data-id="job.id">
            <q-item-section>
              <q-item-label class="text-body2">{{ t(RETENTION_TEXT[job.status]) }}</q-item-label>
              <q-item-label caption>{{ t("referenceCount", { count: job.reference_count }, job.reference_count) }}</q-item-label>
              <admin-status :status="statusOf(`retention:${job.id}`)" />
            </q-item-section>
            <q-item-section side>
              <q-btn
                data-test="approvals-retry"
                flat
                no-caps
                :label="t('Retry')"
                :disable="locked"
                :loading="busy === `retention:${job.id}:retry`"
                @click="retry(job)"
              />
            </q-item-section>
          </q-item>
        </q-list>
      </q-card-section>
    </q-card>
  </div>
</template>

<script>
import { computed, defineComponent, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useAdminStore } from "src/stores/admin.js";
import { useAdminAction } from "src/composables/admin-action.js";
import { approvalGroups, identityPending } from "src/utils/approvals.js";
import AdminStatus from "components/AdminStatus.vue";

// Rhizome's `identityPendingMessage`, by the kind `identityPending` names.
const IDENTITY_TEXT = {
  origin: "Waiting for verification of the originating node. Your submission is saved.",
  upgrade: "Waiting for the speaker identity upgrade. The existing local representation will be preserved; your submission is saved.",
  speaker: "Waiting for administrator approval of the verified speaker's local representation. Your submission is saved.",
  verify: "Waiting for speaker identity verification. Your submission is saved.",
};
// The references Rhizome gave up on copying, and offers to retry; the rest are saved or still trying.
const RETENTION_TEXT = {
  denied: "Referenced thoughts were not copied: access was denied.",
  invalid: "Referenced thoughts were not copied: verification failed.",
};

/**
 * What waits on an administrator from connected nodes, as Rhizome's own
 * speaker approval lists it: speakers from other nodes this node could keep;
 * held claims to recognize as one of this node's speakers (or a new source),
 * and exchanges held while a speaker's identity is verified; then, for
 * information, what was approved here and waits on the other node, and
 * references that could not be copied, each with Retry. Each section hides
 * when empty. A node without a queue (404) has nothing waiting.
 */
export default defineComponent({
  name: "AdminApprovalsPage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const { status, busy, run } = useAdminAction();
    // Set from a decision until its list is read again: the old list must not be decided on.
    const reloading = ref(false);
    const locked = computed(() => Boolean(busy.value) || reloading.value);
    const admin = useAdminStore();

    const groups = ref(null);
    const failed = ref("");
    const peerNames = ref({});
    const candidates = ref([]);
    // Why this node's speakers could not be read; a claim is not approved without them.
    const candidatesFailed = ref("");
    // Only the latest read fills the page, so a slow earlier answer cannot replace it.
    let loads = 0;
    // The local speaker chosen for each unrecognized source: `{ [exchangeId]: { [sourceKey]: speaker_id } }`.
    const choices = reactive({});
    // The item the last outcome belongs to, so it shows there.
    const statusItem = ref(null);

    const empty = computed(() => Object.values(groups.value ?? {}).every((list) => !list.length));
    const itemKeys = computed(() => {
      const { requests = [], decide = [], retention = [] } = groups.value ?? {};
      return new Set([
        ...requests.map((r) => `source:${r.key}`),
        ...decide.map((e) => `exchange:${e.id}`),
        ...retention.map((j) => `retention:${j.id}`),
      ]);
    });
    const statusOf = (key) => (statusItem.value === key ? status.value : null);
    // An outcome whose item has gone (a decision that went through) shows at the top.
    const pageStatus = computed(() => (itemKeys.value.has(statusItem.value) ? null : status.value));

    const speakerOptions = computed(() => [
      { label: t("New source"), value: "" },
      ...candidates.value.map((speaker) => ({ label: speaker.name, value: speaker.speaker_id })),
    ]);

    const nodeName = (nodeId) => peerNames.value[nodeId] || t("another node");
    const sourceNode = (exchange, source) =>
      peerNames.value[source.node_id] || (source.node_id === exchange.peer_id ? nodeName(exchange.peer_id) : t("source node"));
    const title = (exchange) => {
      const kind = exchange.action === "claim" ? t("Historical claim") : exchange.action === "vote" ? t("Vote") : t("Reply");
      return `${kind} · ${nodeName(exchange.peer_id)}`;
    };
    const summary = (exchange) =>
      exchange.draft?.thought || t("{name} is claiming past stakes.", { name: exchange.actor?.name || t("another speaker") });
    const identityText = (exchange) => {
      const kind = identityPending(exchange);
      return kind ? t(IDENTITY_TEXT[kind]) : "";
    };
    const waitingText = (exchange) =>
      exchange.peer_approved
        ? t("Approved on both nodes. Waiting for the exchange to finish.")
        : t("Approved on this node. Still awaiting approval on the other node.");
    const unrecognized = (exchange) => (exchange.sources ?? []).filter((source) => !source.local_speaker_id);

    function choose(exchange, source, id) {
      choices[exchange.id] = { ...choices[exchange.id], [source.key]: id };
    }

    async function load() {
      const rhizome = useRhizome();
      const started = ++loads;
      try {
        let data;
        try {
          data = await rhizome.exchanges();
        } catch (err) {
          // A node without the queue has nothing waiting.
          if (err?.kind !== "notFound") throw err;
          data = null;
        }
        const found = approvalGroups(data);
        found.retention = found.retention.filter((job) => job.status in RETENTION_TEXT);
        // As Rhizome, this node's speakers are read only when a claim waits for one.
        const claims = found.decide.some((exchange) => exchange.action === "claim");
        const [peers, recognition] = await Promise.allSettled([
          rhizome.peers(),
          claims ? rhizome.recognitionCandidates() : Promise.resolve(null),
        ]);
        if (started !== loads) return;
        if (peers.status === "fulfilled") {
          peerNames.value = Object.fromEntries((peers.value?.peers ?? []).map((peer) => [peer.node_id, peer.name]));
        }
        if (recognition.status === "rejected") {
          candidatesFailed.value = recognition.reason?.message || t("This node's speakers could not be read.");
        } else {
          candidatesFailed.value = "";
          if (recognition.value) candidates.value = recognition.value.speakers ?? recognition.value.accounts ?? [];
        }
        groups.value = found;
        failed.value = "";
      } catch (err) {
        if (started !== loads) return;
        failed.value = err?.message || t("This node's approvals could not be read.");
      }
    }

    // Each decision reads the queue again, whether or not it went through,
    // and brings the badge up to date.
    async function decide(item, what, fn, done, failure) {
      if (locked.value) return;
      reloading.value = true;
      statusItem.value = item;
      try {
        await run(`${item}:${what}`, fn, { done, failed: failure });
        await load();
        await admin.refresh();
      } finally {
        reloading.value = false;
      }
    }

    const decideSource = (request, approve) =>
      decide(
        `source:${request.key}`,
        approve ? "approve" : "decline",
        () => useRhizome().decideSource(request.key, approve),
        approve ? t("Kept {name}", { name: request.source.name }) : t("Declined {name}", { name: request.source.name }),
        t("Could not decide"),
      );

    // A source left on "New source" is sent as nothing, so the node keeps it as a new one.
    function decideExchange(exchange, approve) {
      const sources = Object.fromEntries(Object.entries(choices[exchange.id] ?? {}).filter(([, id]) => id));
      return decide(
        `exchange:${exchange.id}`,
        approve ? "approve" : "decline",
        () => useRhizome().decideExchange(exchange.id, approve, sources),
        approve ? t("Approved") : t("Declined"),
        t("Could not decide"),
      );
    }

    const retry = (job) =>
      decide(`retention:${job.id}`, "retry", () => useRhizome().retryRetention(job.id), t("Trying again"), t("Could not retry"));

    load();

    return {
      t,
      RETENTION_TEXT,
      groups,
      failed,
      busy,
      locked,
      candidatesFailed,
      empty,
      choices,
      speakerOptions,
      pageStatus,
      statusOf,
      nodeName,
      sourceNode,
      title,
      summary,
      identityText,
      waitingText,
      unrecognized,
      choose,
      decideSource,
      decideExchange,
      retry,
    };
  },
});
</script>

<style scoped>
.approvals-page__actions {
  gap: 4px;
}
</style>

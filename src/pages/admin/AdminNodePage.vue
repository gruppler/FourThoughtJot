<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-card flat bordered data-test="admin-node">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Names") }}</div>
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
              :loading="busy === 'name'"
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
              :loading="busy === 'iris'"
              @click="save('iris', { iris_name: irisName.trim() })"
            />
          </div>
        </template>
      </q-card-section>
    </q-card>

    <q-card v-if="settings" flat bordered data-test="admin-connection">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Connection address") }}</div>
        <div class="text-caption text-grey-7">
          {{ t("Copy the address another node or app uses to reach this one. Choose how far away it is.") }}
        </div>
        <div v-if="settings.addresses?.length" data-test="admin-address" class="text-body2 jot-selectable">
          {{ settings.addresses[0].replace(/^https:\/\//, "") }}
        </div>
        <div class="row items-center admin-page__row">
          <q-btn
            v-for="scope in SCOPES"
            :key="scope.id"
            :data-test="`admin-copy-${scope.id}`"
            outline
            no-caps
            :label="t(scope.label)"
            :loading="busy === `copy-${scope.id}`"
            @click="copyAddress(scope.id)"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-card v-if="settings" flat bordered data-test="admin-links">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Shared links") }}</div>
        <div class="row no-wrap items-start admin-page__row">
          <q-input
            v-model="appUrl"
            data-test="admin-app-url"
            class="col"
            outlined
            dense
            :label="t('App address')"
            :hint="t('Links to thoughts open here. Leave empty for none.')"
          />
          <q-btn
            data-test="admin-app-url-save"
            outline
            no-caps
            :label="t('Save')"
            :disable="appUrl.trim() === (settings.app_url ?? '')"
            :loading="busy === 'app_url'"
            @click="save('app_url', { app_url: appUrl.trim() })"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-card v-if="settings?.web_push_contact" flat bordered data-test="admin-push">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Push notifications contact") }}</div>
        <div class="row no-wrap items-start admin-page__row">
          <q-input
            v-model="pushContact"
            data-test="admin-push-contact"
            class="col"
            outlined
            dense
            :label="t('Contact')"
            :placeholder="settings.web_push_contact.default"
            :hint="t('pushContactHint')"
          />
          <q-btn
            data-test="admin-push-contact-save"
            outline
            no-caps
            :label="t('Save')"
            :disable="pushContact.trim() === (settings.web_push_contact.saved ?? '')"
            :loading="busy === 'push'"
            @click="save('push', { web_push_contact: pushContact.trim() })"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-card v-if="feed" id="listeners" flat bordered data-test="admin-feed">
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
        <q-banner v-if="feedWarning" data-test="admin-feed-warning" dense rounded :class="feed.refused ? 'bg-negative text-white' : 'bg-warning text-dark'">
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
            :loading="busy === 'feed'"
            @click="save('feed', { feed_listeners: feedLimit })"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-card v-if="update" flat bordered data-test="admin-software">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Rhizome") }}</div>
        <div class="text-body2">
          {{ t("Version {version}", { version: update.version }) }} ·
          {{ update.update_available ? t("Version {latest} is ready", { latest: update.latest }) : t("Up to date") }}
        </div>
        <ul v-if="blockers.length" data-test="admin-update-blockers" class="text-caption text-grey-7 q-my-none">
          <li v-for="reason in blockers" :key="reason">{{ reason }}</li>
        </ul>
        <div v-if="restarting" data-test="admin-update-restarting" class="text-body2">
          <q-spinner size="1em" class="q-mr-xs" />{{ t("Restarting…") }}
        </div>
        <div class="row items-center admin-page__row">
          <q-btn
            data-test="admin-update-check"
            outline
            no-caps
            :label="t('Check')"
            :disable="restarting"
            :loading="busy === 'check'"
            @click="check"
          />
          <q-btn
            v-if="update.update_available"
            data-test="admin-update-apply"
            color="primary"
            no-caps
            :label="t('Update')"
            :disable="!update.can_apply || restarting"
            @click="asking = true"
          />
        </div>
      </q-card-section>
    </q-card>

    <jot-update-card />

    <q-dialog v-model="asking">
      <q-card class="admin-page__dialog">
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("Update to {latest}?", { latest: update?.latest }) }}</div>
          <div class="text-body2">
            {{ t("The node backs up its databases, installs the release, and restarts. Open pages reconnect when it is back. A release that fails to start is rolled back.") }}
          </div>
          <q-checkbox
            v-if="update?.managed_transition"
            v-model="switching"
            data-test="admin-update-switch"
            :label="t('Switch this node to a managed release. Your development files are kept.')"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps :label="t('Cancel')" />
          <q-btn
            data-test="admin-update-confirm"
            color="primary"
            no-caps
            :label="t('Update')"
            :disable="!!update?.managed_transition && !switching"
            @click="apply"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<script>
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { copyToClipboard } from "quasar";
import { useRhizome } from "src/services/rhizome/index.js";
import { useAdminAction } from "src/composables/admin-action.js";
import { useAdminStore } from "stores/admin";
import AdminStatus from "components/AdminStatus.vue";
import JotUpdateCard from "components/JotUpdateCard.vue";

export const REFRESH_MS = 5000;
/** How often a restarting node is asked for its version, and how long before the page gives up. */
export const RESTART_POLL_MS = 3000;
export const RESTART_GIVE_UP_MS = 120000;

const SCOPES = [
  { id: "same_computer", label: "This computer" },
  { id: "local_network", label: "Local network" },
  { id: "internet", label: "Internet" },
];

/**
 * The node itself, for administrators: its names, the address others
 * connect to, the address of shared links, the push contact, where the node
 * reports them its live feed listeners and their limit, and its software
 * with the update it can apply to itself. It reads again every `REFRESH_MS`
 * while the page is visible.
 */
export default defineComponent({
  name: "AdminNodePage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const { status, busy, say, run } = useAdminAction();
    const admin = useAdminStore();
    const route = useRoute();

    const settings = ref(null);
    const failed = ref("");
    const nodeName = ref("");
    const irisName = ref("");
    const feedLimit = ref(null);
    const appUrl = ref("");
    const pushContact = ref("");
    // Null where the node cannot update itself (it has no update status).
    const update = ref(null);
    const asking = ref(false);
    const switching = ref(false);
    const restarting = ref(false);

    // Inputs follow the node until edited.
    function applySettings(value) {
      const previous = settings.value;
      settings.value = value;
      if (!previous || nodeName.value === previous.name) nodeName.value = value.name ?? "";
      if (!previous || irisName.value === previous.iris_name) irisName.value = value.iris_name ?? "";
      if (!previous || appUrl.value === (previous.app_url ?? "")) appUrl.value = value.app_url ?? "";
      if (!previous || pushContact.value === (previous.web_push_contact?.saved ?? "")) pushContact.value = value.web_push_contact?.saved ?? "";
      if (value.feed && (!previous?.feed || feedLimit.value === previous.feed.limit)) feedLimit.value = value.feed.limit;
    }

    async function load() {
      try {
        applySettings(await useRhizome().nodeSettings());
        failed.value = "";
      } catch (err) {
        failed.value = err?.message || t("This node's settings could not be read.");
      }
    }

    // A refused change shows what the node kept. A saved address or contact
    // shows as the node wrote it (no trailing slash, `mailto:` added), so
    // Save does not stay lit for what was typed.
    async function save(what, changes) {
      const saved = await run(what, () => useRhizome().saveNodeSettings(changes), { done: t("Saved"), failed: t("Could not save") });
      if (!saved) return load();
      applySettings(saved);
      if (what === "app_url") appUrl.value = saved.app_url ?? "";
      if (what === "push") pushContact.value = saved.web_push_contact?.saved ?? "";
    }

    // The node's address for the scope chosen, copied without its scheme.
    async function copyAddress(scope) {
      const saved = await run(`copy-${scope}`, async () => {
        const prepared = await useRhizome().prepareShare(scope);
        const address = prepared?.addresses?.[0]?.replace(/^https:\/\//, "");
        if (!address) throw new Error(t("The node has no address to share."));
        await copyToClipboard(address);
        return prepared;
      }, { done: t("Connection address copied"), failed: t("Could not copy the address") });
      if (saved) applySettings(saved);
    }

    async function loadUpdate() {
      try {
        update.value = await useRhizome().updateStatus();
      } catch {
        update.value = null;
      }
    }

    async function check() {
      const checked = await run("check", () => useRhizome().checkUpdate(), { failed: t("Could not check for updates") });
      if (checked) update.value = checked;
      admin.refresh();
    }

    let poll = null;
    const stopPolling = () => {
      clearInterval(poll);
      poll = null;
    };

    // A restarting node is asked until it answers with the target's version
    // (tags carry a "v" the running version lacks), or with a new update
    // result, which also covers a release rolled back to the old version.
    function waitForRestart(target, previous) {
      const started = Date.now();
      restarting.value = true;
      poll = setInterval(async () => {
        if (Date.now() - started >= RESTART_GIVE_UP_MS) {
          stopPolling();
          restarting.value = false;
          say(t("The node has not come back yet"), true);
          return;
        }
        try {
          const now = await useRhizome().updateStatus();
          const finished = now?.last_result?.finished_at ?? null;
          if (now?.version === target.replace(/^v/, "") || (finished && finished !== previous)) {
            stopPolling();
            window.location.reload();
          }
        } catch {
          // The node is down while it restarts.
        }
      }, RESTART_POLL_MS);
    }

    async function apply() {
      const target = update.value.latest;
      const previous = update.value.last_result?.finished_at ?? null;
      const switched = !!update.value.managed_transition && switching.value;
      asking.value = false;
      switching.value = false;
      const answer = await run("update", () => useRhizome().applyUpdate(target, switched), { failed: t("Could not start the update") });
      if (answer) {
        waitForRestart(answer.target ?? target, previous);
        return;
      }
      // A refusal comes with the status it was judged by; read it again if not.
      await loadUpdate();
      admin.refresh();
    }

    const blockers = computed(() => update.value?.blockers ?? []);

    const feed = computed(() => settings.value?.feed ?? null);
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
      if (document.visibilityState === "visible" && !busy.value) load();
    };
    onMounted(async () => {
      await Promise.all([load(), loadUpdate()]);
      timer = setInterval(tick, REFRESH_MS);
      // The listeners notification opens the page at the feed card.
      if (route.hash === "#listeners") {
        await nextTick();
        document.getElementById("listeners")?.scrollIntoView?.();
      }
    });
    onBeforeUnmount(() => {
      clearInterval(timer);
      stopPolling();
    });

    return {
      t, settings, failed, status, busy, nodeName, irisName, appUrl, pushContact, feed, feedLimit, feedMax, feedWarning,
      update, blockers, asking, switching, restarting, SCOPES, save, copyAddress, check, apply,
    };
  },
});
</script>

<style scoped>
.admin-page__row {
  gap: 8px;
}
.admin-page__dialog {
  max-width: 420px;
}
</style>

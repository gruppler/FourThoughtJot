<template>
  <q-card v-if="update" flat bordered data-test="jot-software">
    <q-card-section class="jot-stack">
      <div class="text-subtitle1">{{ t("Jot") }}</div>
      <div data-test="jot-update-version" class="text-body2">
        {{ t("Version {version}", { version: update.version }) }}<template v-if="state"> · {{ state }}</template>
      </div>
      <ul v-if="update.blockers.length" data-test="jot-update-blockers" class="text-caption text-grey-7 q-my-none">
        <li v-for="reason in update.blockers" :key="reason">{{ reason }}</li>
      </ul>
      <div v-if="message" data-test="jot-update-message" role="status" class="text-body2 jot-selectable" :class="{ 'text-negative': message.error }">
        {{ message.text }}
      </div>
      <div v-if="working" data-test="jot-update-step" role="status" class="text-body2">
        <q-spinner size="1em" class="q-mr-xs" />{{ t(STEPS[update.step] ?? "Updating…") }}
      </div>
      <div class="row items-center q-gutter-sm">
        <q-btn data-test="jot-update-check" outline no-caps :label="t('Check')" :disable="working" :loading="checking" @click="check" />
        <q-btn
          v-if="update.update_available"
          data-test="jot-update-apply"
          color="primary"
          text-color="on-primary"
          no-caps
          :label="t('Update')"
          :disable="!update.can_apply || working"
          @click="setAsking(true)"
        />
      </div>
    </q-card-section>

    <q-dialog :model-value="asking" @update:model-value="setAsking">
      <q-card class="jot-update__dialog column no-wrap" style="width: min(520px, 94vw)">
        <q-card-section class="jot-stack">
          <div class="text-h6">{{ t("Update Jot to {latest}?", { latest: update.latest }) }}</div>
          <div class="text-body2">
            {{ t("The new version is built and tried out first, which takes a few minutes. Jot keeps running meanwhile, and stays as it is if anything fails.") }}
          </div>
        </q-card-section>
        <div v-if="update.releases.length" class="col scroll">
          <whats-new-release v-for="(release, i) in update.releases" :key="release.version" :release="release" :latest="i === 0" />
        </div>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps :label="t('Cancel')" />
          <q-btn data-test="jot-update-confirm" color="primary" text-color="on-primary" no-caps :label="t('Update')" @click="apply" />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-card>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { checkForUpdate } from "src/services/app-update.js";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { useAdminStore } from "stores/admin";
import WhatsNewRelease from "components/WhatsNewRelease.vue";

/** How often a server being updated is asked how far it is. */
export const POLL_MS = 3000;
/** How long it may go unanswered (it restarts at the end) before the page says so. */
export const SILENT_MS = 2 * 60 * 1000;

const STEPS = {
  downloading: "Downloading the new version…",
  building: "Building the new version…",
  testing: "Trying the new version…",
  installing: "Installing the new version…",
};

/**
 * The copy of Jot this node serves, and its update to the newest release
 * (deploy/update.mjs). Shown only where Jot's own server answers for it: not
 * behind Caddy or nginx alone. An update goes on without this page, which
 * follows it, and once it is in place looks for the new app for this window.
 */
export default defineComponent({
  name: "JotUpdateCard",
  components: { WhatsNewRelease },
  setup() {
    const { t } = useI18n();
    const admin = useAdminStore();
    const { open: asking, setOpen: setAsking } = useRouteDialog("update-jot");
    const update = ref(null);
    const checking = ref(false);
    const working = ref(false);
    const message = ref(null);
    const say = (text, error = false) => (message.value = { text, error });

    const state = computed(() => {
      const { update_available, latest, check_error, checked_at } = update.value;
      if (update_available) return t("Version {latest} is ready", { latest });
      if (check_error) return t("Could not check for updates");
      return checked_at ? t("Up to date") : "";
    });

    let timer = null;
    let answeredAt = 0;
    let gone = false;
    const stop = () => {
      clearTimeout(timer);
      timer = null;
    };

    function finished(result) {
      working.value = false;
      admin.refresh();
      if (!result?.ok) {
        say(t("The update failed, and Jot is as it was: {error}", { error: result?.error ?? t("no reason given") }), true);
        return;
      }
      say(
        result.restart_needed
          ? t("Jot {version} is installed. Restart Jot's server to finish.", { version: result.target })
          : t("Jot {version} is installed.", { version: result.target })
      );
      checkForUpdate().catch(() => {});
    }

    // `previous`: when the last update before this one finished.
    function follow(previous) {
      working.value = true;
      answeredAt = Date.now();
      const ask = async () => {
        const now = await useRhizome().jotUpdateStatus().catch(() => null);
        if (gone) return;
        if (now) {
          answeredAt = Date.now();
          update.value = now;
          if (!now.step && now.last_result?.finished_at && now.last_result.finished_at !== previous) return finished(now.last_result);
        }
        if (Date.now() - answeredAt >= SILENT_MS || (now && !now.step)) {
          working.value = false;
          say(now ? t("The update stopped before it finished") : t("Jot's server has not come back yet"), true);
          return;
        }
        timer = setTimeout(ask, POLL_MS);
      };
      timer = setTimeout(ask, POLL_MS);
    }

    async function check() {
      checking.value = true;
      message.value = null;
      try {
        update.value = await useRhizome().checkJotUpdate();
        if (update.value.check_error) say(update.value.check_error, true);
      } catch (err) {
        say(err?.message || t("Could not check for updates"), true);
      } finally {
        checking.value = false;
      }
      admin.refresh();
    }

    async function apply() {
      const { latest, last_result } = update.value;
      message.value = null;
      working.value = true;
      setAsking(false);
      try {
        await useRhizome().applyJotUpdate(latest);
        if (!gone) follow(last_result?.finished_at ?? null);
      } catch (err) {
        working.value = false;
        say(err?.message || t("Could not start the update"), true);
        // A refusal comes with the status it was judged by.
        if (err?.data?.status) update.value = err.data.status;
      }
    }

    onMounted(async () => {
      update.value = await useRhizome().jotUpdateStatus().catch(() => null);
      // Started from another page, or before this one was reloaded.
      if (!gone && update.value?.step) follow(update.value.last_result?.finished_at ?? null);
    });
    onBeforeUnmount(() => {
      gone = true;
      stop();
    });

    return { t, STEPS, update, state, asking, setAsking, checking, working, message, check, apply };
  },
});
</script>

<style scoped>
.jot-update__dialog {
  max-height: 90vh;
}
</style>

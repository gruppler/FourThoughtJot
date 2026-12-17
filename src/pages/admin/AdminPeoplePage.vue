<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-card flat bordered data-test="people-add">
      <q-form class="jot-stack q-pa-md" autocomplete="off" @submit.prevent="add">
        <div class="text-subtitle1">{{ t("Add a speaker") }}</div>
        <q-input
          v-model="name"
          data-test="people-add-name"
          dense
          outlined
          autocomplete="off"
          :label="t('Name')"
          :hint="t('They sign in with it: letters, numbers, dots, dashes, or underscores.')"
          :disable="busy === 'add'"
        />
        <q-input
          v-model="password"
          data-test="people-add-password"
          dense
          outlined
          autocomplete="new-password"
          :type="showPassword ? 'text' : 'password'"
          :label="t('Starting password')"
          :hint="t('At least 10 characters. Give it to them yourself.')"
          :disable="busy === 'add'"
        >
          <template #append>
            <q-btn
              data-test="people-add-password-show"
              flat
              round
              dense
              :icon="showPassword ? icons.hide_password : icons.show_password"
              @click="showPassword = !showPassword"
            >
              <q-tooltip>{{ showPassword ? t("Hide password") : t("Show password") }}</q-tooltip>
            </q-btn>
          </template>
        </q-input>
        <div class="people-page__access">
          <q-toggle
            v-for="key in ACCESS"
            :key="key"
            v-model="access[key]"
            :data-test="`people-add-access-${key}`"
            :label="t(ACCESS_LABELS[key])"
            :disable="busy === 'add'"
          />
        </div>
        <div class="row justify-end">
          <q-btn
            data-test="people-add-submit"
            type="submit"
            unelevated
            no-caps
            color="primary"
            text-color="on-primary"
            :icon="icons.add"
            :label="t('Add speaker')"
            :disable="!name.trim() || !password"
            :loading="busy === 'add'"
          />
        </div>
      </q-form>
    </q-card>

    <q-skeleton v-if="!accounts && !failed" type="rect" height="120px" />
    <q-card
      v-for="item in accounts"
      :key="item.account.account_id"
      flat
      bordered
      data-test="people-account"
      :data-login="item.account.login_name"
    >
      <q-card-section class="jot-stack">
        <div class="row items-start no-wrap">
          <div class="col">
            <div class="text-subtitle1">{{ item.speaker.display_name }}</div>
            <div class="text-caption text-grey-7 jot-selectable">{{ item.account.login_name }}</div>
            <div class="text-caption text-grey-7">
              {{ item.account.last_login_at ? t("Last signed in {time}", { time: formatTimestamp(item.account.last_login_at) }) : t("Never signed in") }}
            </div>
          </div>
          <q-badge
            data-test="people-standing"
            :color="isAdmin(item) ? 'primary' : item.account.status === 'suspended' ? 'negative' : 'positive'"
            :label="standing(item)"
          />
        </div>
        <div class="people-page__access">
          <q-toggle
            v-for="key in ACCESS"
            :key="key"
            :data-test="`people-access-${key}`"
            :model-value="Boolean(item.access?.[key])"
            :label="t(ACCESS_LABELS[key])"
            :disable="isAdmin(item) || busy === `${item.account.account_id}:${key}`"
            @update:model-value="(on) => setAccess(item, key, on)"
          />
        </div>
        <div v-if="!isAdmin(item)" class="row justify-end people-page__actions">
          <q-btn
            data-test="people-suspend"
            flat
            no-caps
            :label="item.account.status === 'suspended' ? t('Reactivate') : t('Suspend')"
            :loading="busy === `${item.account.account_id}:status`"
            @click="setStatus(item, item.account.status === 'suspended' ? 'active' : 'suspended')"
          />
          <q-btn
            data-test="people-reset"
            flat
            no-caps
            :icon="icons.password"
            :label="t('Reset password')"
            @click="openReset(item)"
          />
          <q-btn
            data-test="people-delete"
            flat
            no-caps
            color="negative"
            :icon="icons.delete"
            :label="t('Delete')"
            @click="deleting = item"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-dialog :model-value="Boolean(resetting)" @update:model-value="(open) => open || closeReset()" @hide="newPassword = ''">
      <q-card data-test="people-reset-dialog" style="min-width: min(360px, 90vw)">
        <q-form @submit.prevent="reset">
          <q-card-section class="text-subtitle1">
            {{ t("Reset {name}'s password", { name: resetting?.speaker.display_name }) }}
          </q-card-section>
          <q-card-section class="q-pt-none jot-stack">
            <div class="text-body2">{{ t("They are signed out everywhere, and sign in again with the new password.") }}</div>
            <q-input
              v-model="newPassword"
              data-test="people-reset-password"
              dense
              outlined
              autofocus
              autocomplete="new-password"
              :type="showNewPassword ? 'text' : 'password'"
              :label="t('New password')"
              :disable="busy === 'reset'"
            >
              <template #append>
                <q-btn
                  data-test="people-reset-password-show"
                  flat
                  round
                  dense
                  :icon="showNewPassword ? icons.hide_password : icons.show_password"
                  @click="showNewPassword = !showNewPassword"
                >
                  <q-tooltip>{{ showNewPassword ? t("Hide password") : t("Show password") }}</q-tooltip>
                </q-btn>
              </template>
            </q-input>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn v-close-popup flat no-caps :label="t('Cancel')" />
            <q-btn
              data-test="people-reset-yes"
              type="submit"
              unelevated
              no-caps
              color="primary"
              text-color="on-primary"
              :label="t('Reset password')"
              :disable="!newPassword"
              :loading="busy === 'reset'"
            />
          </q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>

    <q-dialog :model-value="Boolean(deleting)" @update:model-value="(open) => open || (deleting = null)">
      <q-card data-test="people-delete-confirm" style="min-width: min(360px, 90vw)">
        <q-card-section class="text-body2">
          {{ t("Delete {name}? Their thoughts stay, no longer tied to a login. This can't be undone.", { name: deleting?.speaker.display_name }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps :label="t('Cancel')" />
          <q-btn
            data-test="people-delete-yes"
            unelevated
            no-caps
            color="negative"
            :label="t('Delete')"
            :loading="busy === 'delete'"
            @click="remove"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<script>
import { defineComponent, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useAdminAction } from "src/composables/admin-action.js";
import { formatTimestamp } from "src/utils/relative-time.js";
import AdminStatus from "components/AdminStatus.vue";
import ICONS from "src/icons.js";

// What a speaker may do, in Rhizome's names, and what a new one starts with.
const ACCESS = ["stake", "use_local_models", "use_paid_models", "use_subscription_models", "use_agents", "use_web_search"];
const ACCESS_LABELS = {
  stake: "Stake thoughts",
  use_local_models: "Use local models",
  use_paid_models: "Use paid models",
  use_subscription_models: "Use subscription models",
  use_agents: "Use agents",
  use_web_search: "Search the web",
};
const startingAccess = () => Object.fromEntries(ACCESS.map((key) => [key, key === "stake"]));

/**
 * The accounts on this node, for administrators: adding a speaker with a
 * starting password and what they may do; then each account, where a
 * speaker can be suspended or reactivated, given or denied each kind of
 * access, have their password reset, or be deleted after asking. The
 * administrator may do everything and is not changed here. Rhizome has no
 * rename, and a speaker's name is also their login name.
 */
export default defineComponent({
  name: "AdminPeoplePage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const { status, busy, say, run } = useAdminAction();

    const accounts = ref(null);
    const failed = ref("");
    const name = ref("");
    const password = ref("");
    const showPassword = ref(false);
    const access = reactive(startingAccess());
    const resetting = ref(null);
    const newPassword = ref("");
    const showNewPassword = ref(false);
    const deleting = ref(null);

    const isAdmin = (item) => item.authority === "admin";
    const standing = (item) =>
      isAdmin(item) ? t("Administrator") : item.account.status === "suspended" ? t("Suspended") : t("Active");

    async function load() {
      try {
        accounts.value = (await useRhizome().adminSpeakers()).accounts ?? [];
        failed.value = "";
      } catch (err) {
        failed.value = err?.message || t("This node's accounts could not be read.");
      }
    }

    // A refused speaker keeps the form as typed, so it can be fixed.
    async function add() {
      const wanted = name.value.trim();
      if (!wanted || !password.value || busy.value) return;
      const created = await run(
        "add",
        () => useRhizome().createSpeaker({ speaker_name: wanted, password: password.value, access: { ...access } }),
        { failed: t("Could not add the speaker") },
      );
      if (!created) return;
      say(t("Added {name}", { name: created.speaker?.display_name || wanted }));
      name.value = "";
      password.value = "";
      showPassword.value = false;
      Object.assign(access, startingAccess());
      await load();
    }

    async function setStatus(item, next) {
      const ok = await run(`${item.account.account_id}:status`, () => useRhizome().updateSpeaker(item.account.account_id, { status: next }), {
        failed: t("Could not change the account"),
      });
      if (ok) say(next === "suspended" ? t("{name} is suspended", { name: item.speaker.display_name }) : t("{name} is active again", { name: item.speaker.display_name }));
      await load();
    }

    // The toggle moves at once; a refusal shows what the node kept.
    async function setAccess(item, key, on) {
      item.access = { ...item.access, [key]: on };
      const ok = await run(`${item.account.account_id}:${key}`, () => useRhizome().updateSpeaker(item.account.account_id, { access: { [key]: on } }), {
        done: t("Saved"),
        failed: t("Could not save"),
      });
      if (!ok) await load();
    }

    function openReset(item) {
      newPassword.value = "";
      showNewPassword.value = false;
      resetting.value = item;
    }
    // The new password is not kept once the dialog closes.
    function closeReset() {
      resetting.value = null;
      newPassword.value = "";
    }

    async function reset() {
      const item = resetting.value;
      if (!item || !newPassword.value || busy.value) return;
      const ok = await run("reset", () => useRhizome().resetSpeakerPassword(item.account.account_id, newPassword.value), {
        failed: t("Could not reset the password"),
      });
      if (!ok) return;
      closeReset();
      say(t("Reset {name}'s password; they are signed out everywhere", { name: item.speaker.display_name }));
    }

    async function remove() {
      const item = deleting.value;
      const result = await run("delete", () => useRhizome().removeSpeaker(item.account.account_id), { failed: t("Could not delete the speaker") });
      if (result) {
        deleting.value = null;
        const count = Number(result.released_stakes) || 0;
        say(t("deletedSpeaker", { name: item.speaker.display_name, count }, count));
      }
      await load();
    }

    load();

    return {
      t,
      icons: ICONS,
      ACCESS,
      ACCESS_LABELS,
      formatTimestamp,
      accounts,
      failed,
      status,
      busy,
      name,
      password,
      showPassword,
      access,
      resetting,
      newPassword,
      showNewPassword,
      deleting,
      isAdmin,
      standing,
      add,
      setStatus,
      setAccess,
      openReset,
      closeReset,
      reset,
      remove,
    };
  },
});
</script>

<style scoped>
.people-page__access {
  display: flex;
  flex-wrap: wrap;
  gap: 0 16px;
}
.people-page__actions {
  gap: 4px;
}
</style>

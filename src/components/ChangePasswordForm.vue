<template>
  <div class="change-password">
    <q-btn
      v-if="!open"
      data-test="change-password-open"
      class="self-start"
      flat
      no-caps
      color="primary"
      :icon="icons.password"
      :label="t('Change password')"
      @click="open = true"
    />
    <q-slide-transition>
      <q-form v-if="open" data-test="change-password" class="jot-stack" autocomplete="on" @submit.prevent="submit">
        <q-input
          v-model="current"
          data-test="current-password"
          type="password"
          autocomplete="current-password"
          outlined
          dense
          :label="t('Current password')"
          :disable="saving"
        />
        <q-input
          v-model="next"
          data-test="new-password"
          type="password"
          autocomplete="new-password"
          outlined
          dense
          :label="t('New password')"
          :disable="saving"
        />
        <q-input
          v-model="confirm"
          data-test="confirm-password"
          type="password"
          autocomplete="new-password"
          outlined
          dense
          :label="t('Confirm new password')"
          :disable="saving"
          :error="mismatch"
          :error-message="t('The new passwords do not match.')"
        />
        <div v-if="message" data-test="change-password-message" role="status" class="jot-selectable" :class="failed ? 'text-negative' : 'text-positive'">
          {{ message }}
        </div>
        <div class="row q-gutter-sm">
          <q-btn
            data-test="change-password-save"
            type="submit"
            unelevated
            no-caps
            color="primary"
            text-color="on-primary"
            :label="t('Change password')"
            :loading="saving"
            :disable="!ready"
          />
          <q-btn data-test="change-password-cancel" flat no-caps :label="t('Cancel')" :disable="saving" @click="close" />
        </div>
      </q-form>
    </q-slide-transition>
  </div>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import ICONS from "src/icons.js";

/**
 * Changes the signed-in account's password on its node: the current one,
 * then the new one twice. The node decides what it accepts; its refusal is
 * shown as given. The fields are cleared after a change and on Cancel.
 */
export default defineComponent({
  name: "ChangePasswordForm",
  setup() {
    const { t } = useI18n();
    const open = ref(false);
    const current = ref("");
    const next = ref("");
    const confirm = ref("");
    const saving = ref(false);
    const message = ref("");
    const failed = ref(false);

    const mismatch = computed(() => Boolean(confirm.value) && confirm.value !== next.value);
    const ready = computed(() => Boolean(current.value && next.value) && next.value === confirm.value);

    function clear() {
      current.value = "";
      next.value = "";
      confirm.value = "";
    }
    function close() {
      clear();
      message.value = "";
      open.value = false;
    }

    async function submit() {
      if (!ready.value || saving.value) return;
      saving.value = true;
      message.value = "";
      try {
        await useRhizome().changePassword(current.value, next.value);
        clear();
        failed.value = false;
        message.value = t("Password changed.");
      } catch (err) {
        failed.value = true;
        message.value = err.message || t("Could not change the password.");
      } finally {
        saving.value = false;
      }
    }

    return { t, icons: ICONS, open, current, next, confirm, saving, message, failed, mismatch, ready, submit, close };
  },
});
</script>

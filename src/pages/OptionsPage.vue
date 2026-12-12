<template>
  <div class="options-page q-pa-md column q-gutter-lg">
    <div class="text-h5">{{ t("Options") }}</div>

    <section class="column q-gutter-sm">
      <q-input
        v-model="input"
        data-test="node-input"
        :label="t('Home node')"
        :hint="t('Full URL with protocol, e.g. https://rhizome.example.com')"
        autocomplete="url"
        outlined
      />
      <div v-if="nodeError" data-test="node-error" class="text-negative" role="alert">
        {{ nodeError }}
      </div>
      <div>
        <q-btn
          data-test="save"
          color="primary"
          text-color="on-primary"
          :label="t('Save')"
          :loading="saving"
          @click="save"
        />
      </div>
    </section>

    <section v-if="showGrant" data-test="grant" class="column q-gutter-sm">
      <div class="text-body2">{{ t("grantAccessExplanation") }}</div>
      <div v-if="accessMessage" class="text-warning">{{ accessMessage }}</div>
      <div>
        <q-btn
          data-test="grant-access"
          color="primary"
          outline
          :label="t('Grant access')"
          :loading="saving"
          @click="grantAccess"
        />
      </div>
    </section>

    <section v-if="session.status === 'authenticated'" data-test="account" class="column q-gutter-xs">
      <div class="text-subtitle1">{{ t("Account") }}</div>
      <div class="text-body1">{{ session.displayName }}</div>
      <div class="text-caption text-grey">{{ t("Node") }}: {{ session.nodeUrl }}</div>
      <div>
        <q-btn
          data-test="logout"
          color="negative"
          outline
          :label="t('Log Out')"
          :loading="loggingOut"
          @click="logout"
        />
      </div>
    </section>
    <section v-else>
      <login-form @access-needed="accessNeeded" />
    </section>

    <section>
      <defaults-selects />
    </section>
  </div>
</template>

<script>
import { computed, defineComponent, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";
import { leavingSession } from "src/router/session-redirect.js";
import { normalizeNodeUrl } from "src/services/rhizome/node-url.js";
import { requestNodePermission } from "src/services/rhizome/node-permission.js";
import LoginForm from "components/LoginForm.vue";
import DefaultsSelects from "components/DefaultsSelects.vue";

const ACCESS_KINDS = new Set(["origin", "permission"]);

const webext = () => globalThis.browser ?? globalThis.chrome;

/**
 * Extension options: the home node, host access to it, login and defaults.
 *
 * Host access is requested only from the Save and Grant access click
 * handlers, synchronously, before anything is awaited: browsers grant it only
 * during the user gesture, which ends at the first `await`.
 */
export default defineComponent({
  name: "OptionsPage",
  components: { LoginForm, DefaultsSelects },
  setup() {
    const { t } = useI18n();
    const session = useSessionStore();

    const input = ref(session.nodeUrl ?? "");
    // null until the background has answered.
    const granted = ref(null);
    const nodeError = ref("");
    const loginAccessError = ref("");
    const saving = ref(false);
    const loggingOut = ref(false);

    const showGrant = computed(() => granted.value === false && Boolean(session.nodeUrl));
    const accessMessage = computed(() => {
      if (loginAccessError.value) return loginAccessError.value;
      const err = session.lastError;
      return err && ACCESS_KINDS.has(err.kind) ? err.message : "";
    });

    onMounted(async () => {
      try {
        const status = await session.nodeStatus();
        granted.value = status.granted;
        if (!input.value) input.value = status.nodeUrl ?? "";
      } catch {}
    });

    async function settle(asked, refresh) {
      try {
        try {
          await asked;
        } catch (err) {
          nodeError.value = err.message;
        }
        granted.value = (await refresh()).granted;
        input.value = session.nodeUrl;
        if (granted.value) {
          loginAccessError.value = "";
          await session.init();
        }
      } catch (err) {
        nodeError.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    // Returns the origin to ask access for, or null after showing why there is none.
    function begin() {
      if (saving.value) return null;
      const origin = normalizeNodeUrl(input.value);
      if (!origin) {
        nodeError.value = t("Must be a valid http:// or https:// address");
        return null;
      }
      nodeError.value = "";
      saving.value = true;
      return origin;
    }

    function save() {
      const origin = begin();
      if (!origin) return;
      const url = input.value;
      const asked = requestNodePermission(webext(), origin);
      settle(asked, () => session.setNode(url));
    }

    function grantAccess() {
      const origin = begin();
      if (!origin) return;
      const url = input.value;
      const asked = requestNodePermission(webext(), origin);
      settle(asked, () => (origin === session.nodeUrl ? session.nodeStatus() : session.setNode(url)));
    }

    function accessNeeded(err) {
      granted.value = false;
      loginAccessError.value = err.message;
    }

    const logout = async () => {
      if (loggingOut.value) return;
      loggingOut.value = true;
      try {
        await leavingSession(() => session.logout());
      } finally {
        loggingOut.value = false;
      }
    };

    return {
      t,
      session,
      input,
      nodeError,
      saving,
      showGrant,
      accessMessage,
      save,
      grantAccess,
      accessNeeded,
      loggingOut,
      logout,
    };
  },
});
</script>

<style scoped>
.options-page {
  max-width: 560px;
  margin: 0 auto;
}
</style>

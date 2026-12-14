<template>
  <q-form class="jot-stack" @submit="submit">
    <q-input
      v-model="loginName"
      name="login_name"
      :label="t('Login Name')"
      autocomplete="username"
      outlined
    />
    <q-input
      v-model="password"
      name="password"
      type="password"
      :label="t('Password')"
      autocomplete="current-password"
      outlined
    />
    <div v-if="error" class="text-negative jot-selectable" role="alert">{{ error }}</div>
    <q-btn
      class="self-start"
      type="submit"
      color="primary"
      text-color="on-primary"
      :label="t('Log In')"
      :loading="submitting"
      :disable="submitting || rateLimited"
    />
  </q-form>
</template>

<script>
import { defineComponent, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useSessionStore } from "stores/session";

const RATE_LIMIT_MS = 30_000;
const ACCESS_KINDS = new Set(["origin", "permission"]);

export default defineComponent({
  name: "LoginForm",
  emits: ["success", "access-needed"],
  setup(_, { emit }) {
    const { t } = useI18n();
    const session = useSessionStore();
    const loginName = ref("");
    const password = ref("");
    const error = ref("");
    const submitting = ref(false);
    const rateLimited = ref(false);
    let rateTimer;

    async function submit() {
      if (submitting.value || rateLimited.value) return;
      submitting.value = true;
      error.value = "";
      try {
        emit("success", await session.login(loginName.value, password.value));
      } catch (err) {
        error.value = err.message;
        if (err.kind === "rateLimited") {
          rateLimited.value = true;
          rateTimer = setTimeout(() => (rateLimited.value = false), RATE_LIMIT_MS);
        }
        if (ACCESS_KINDS.has(err.kind)) emit("access-needed", err);
      } finally {
        password.value = "";
        submitting.value = false;
      }
    }

    onBeforeUnmount(() => clearTimeout(rateTimer));

    return { t, loginName, password, error, submitting, rateLimited, submit };
  },
});
</script>

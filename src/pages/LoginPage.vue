<template>
  <div class="fullscreen flex flex-center q-pa-md">
    <div class="login-page column q-gutter-md">
      <div class="text-h5">{{ t("appTitle") }}</div>
      <login-form @success="done" />
    </div>
  </div>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import LoginForm from "components/LoginForm.vue";

/**
 * `next` when it is a same-app path (`/…`, but not `//…` or `/\…`, which
 * browsers read as another host); `/` otherwise.
 */
export function safeNext(next) {
  return typeof next === "string" && /^\/(?![/\\])/.test(next) ? next : "/";
}

export default defineComponent({
  name: "LoginPage",
  components: { LoginForm },
  setup() {
    const { t } = useI18n();
    const route = useRoute();
    const router = useRouter();

    const done = () => router.replace(safeNext(route.query.next));

    return { t, done };
  },
});
</script>

<style scoped>
.login-page {
  width: 100%;
  max-width: 360px;
}
</style>

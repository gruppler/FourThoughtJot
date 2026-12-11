<template>
  <q-layout view="hHh lpR fFf">
    <q-page-container>
      <q-page class="flex flex-center column q-gutter-md q-pa-md">
        <div data-test="not-found" class="text-h5">{{ t("Page not found") }}</div>
        <router-link data-test="home" to="/">{{ t("Go home") }}</router-link>
      </q-page>
    </q-page-container>
  </q-layout>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";

// The catch-all route sits outside AppLayout, and QPage needs a QLayout ancestor.
export default defineComponent({
  name: "NotFoundPage",
  setup() {
    const { t } = useI18n();
    return { t };
  },
});
</script>

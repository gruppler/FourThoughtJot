<template>
  <div data-test="admin-soon" class="text-body2 text-grey-7">{{ t("Coming") }}</div>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";

// Stands in for an admin page not built yet.
export default defineComponent({
  name: "AdminSoonPage",
  setup() {
    return { t: useI18n().t };
  },
});
</script>

<template>
  <div class="q-pa-md text-h5">{{ t("Feed") }}</div>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";

export default defineComponent({
  name: "FeedPage",
  setup() {
    const { t } = useI18n();
    return { t };
  },
});
</script>

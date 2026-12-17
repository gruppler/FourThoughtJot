<template>
  <q-badge
    v-if="total > 0"
    data-test="outbox-badge"
    class="cursor-pointer"
    :class="{ 'outbox-badge--failed': failed }"
    :color="failed ? 'negative' : 'on-primary'"
    :text-color="failed ? 'white' : 'primary-solid'"
    :label="String(total)"
    :aria-label="`${t('Outbox')}: ${total}`"
    role="link"
    @click="router.push('/settings')"
  >
    <q-tooltip>{{ t("Outbox") }}</q-tooltip>
  </q-badge>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useOutboxStore } from "stores/outbox";

/**
 * The number of outbox items waiting or failed, hidden when there are none.
 * It sits on the primary header, so it is inverted (on-primary with the type
 * colour as text), or `negative` with an on-primary ring when any failed: red
 * alone falls under 3:1 against the blue, orange and violet headers. A click
 * opens Settings, which lists them.
 */
export default defineComponent({
  name: "OutboxBadge",
  setup() {
    const { t } = useI18n();
    const router = useRouter();
    const outbox = useOutboxStore();
    const total = computed(() => outbox.count + outbox.failedCount);
    const failed = computed(() => outbox.failedCount > 0);
    return { t, router, total, failed };
  },
});
</script>

<style scoped>
.outbox-badge--failed {
  box-shadow: 0 0 0 2px var(--jot-on-primary);
}
</style>

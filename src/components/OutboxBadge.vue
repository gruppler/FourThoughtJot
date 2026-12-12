<template>
  <q-badge
    v-if="total > 0"
    data-test="outbox-badge"
    class="cursor-pointer"
    :color="outbox.failedCount > 0 ? 'negative' : 'primary'"
    :text-color="outbox.failedCount > 0 ? 'white' : 'on-primary'"
    :label="String(total)"
    :aria-label="`${t('Outbox')}: ${total}`"
    :title="t('Outbox')"
    role="link"
    @click="router.push('/settings')"
  />
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useOutboxStore } from "stores/outbox";

/**
 * The number of outbox items waiting or failed, hidden when there are none
 * and coloured `negative` when any failed. A click opens Settings, which
 * lists them.
 */
export default defineComponent({
  name: "OutboxBadge",
  setup() {
    const { t } = useI18n();
    const router = useRouter();
    const outbox = useOutboxStore();
    const total = computed(() => outbox.count + outbox.failedCount);
    return { t, router, outbox, total };
  },
});
</script>

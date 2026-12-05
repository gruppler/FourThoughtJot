<template>
  <div class="outbox-list column q-gutter-sm">
    <div class="text-subtitle1">{{ t("Outbox") }}</div>
    <div v-if="!outbox.items.length" data-test="outbox-empty" class="text-caption text-grey">
      {{ t("Nothing waiting to send") }}
    </div>
    <q-list v-else bordered separator>
      <q-item v-for="item in outbox.items" :key="item.clientId" data-test="outbox-item">
        <q-item-section>
          <q-item-label overline>
            {{ t(item.kind === "stake" ? "Stake" : "Vote") }}
            ·
            <span data-test="state" :class="item.state === 'failed' ? 'text-negative' : ''">
              {{ t(item.state === "failed" ? "Failed" : "Queued") }}
            </span>
          </q-item-label>
          <template v-if="outbox.isCurrent(item)">
            <q-item-label data-test="summary" class="ellipsis-2-lines">{{ summary(item) }}</q-item-label>
            <q-item-label v-if="item.lastError" data-test="error" caption class="text-negative">
              {{ item.lastError.message }}
            </q-item-label>
          </template>
          <template v-else>
            <q-item-label data-test="queued-at" caption>{{ date.formatDate(item.queuedAt, "YYYY-MM-DD HH:mm") }}</q-item-label>
            <q-item-label data-test="other-account" caption class="text-warning">
              {{ t("Another account or node") }}
            </q-item-label>
          </template>
          <div v-if="confirming === item.clientId" data-test="confirm-discard" class="row items-center q-gutter-sm q-mt-xs">
            <span class="text-caption">{{ t("Discard this item?") }}</span>
            <q-btn data-test="confirm-discard-yes" flat dense size="sm" color="negative" :label="t('Discard')" @click="discard(item)" />
            <q-btn data-test="confirm-discard-no" flat dense size="sm" :label="t('Keep')" @click="confirming = null" />
          </div>
        </q-item-section>
        <q-item-section side>
          <div class="row no-wrap q-gutter-xs">
            <q-btn
              v-if="item.state === 'failed' && outbox.isCurrent(item)"
              data-test="retry"
              flat
              round
              dense
              icon="update"
              :aria-label="t('Retry')"
              @click="outbox.retry(item.clientId)"
            />
            <q-btn
              v-if="outbox.isCurrent(item)"
              data-test="discard"
              flat
              round
              dense
              icon="delete"
              :aria-label="t('Discard')"
              @click="confirming = item.clientId"
            />
          </div>
        </q-item-section>
      </q-item>
    </q-list>
  </div>
</template>

<script>
import { defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { date } from "quasar";
import { useOutboxStore } from "stores/outbox";

/**
 * Every outbox item with its kind and state. Items of the current account
 * and node also show their text and last error, and can be discarded after
 * an inline confirmation, or retried when failed. Items of another account or
 * node show only when they were queued, so a shared device does not reveal
 * them.
 */
export default defineComponent({
  name: "OutboxList",
  setup() {
    const { t } = useI18n();
    const outbox = useOutboxStore();
    outbox.load();
    const confirming = ref(null);

    const summary = (item) =>
      item.kind === "stake"
        ? item.payload.thought
        : `#${item.payload.id} · ${t("Verity")} ${item.payload.verity} · ${t("Valence")} ${item.payload.valence}`;

    function discard(item) {
      confirming.value = null;
      outbox.discard(item.clientId);
    }

    return { t, date, outbox, confirming, summary, discard };
  },
});
</script>

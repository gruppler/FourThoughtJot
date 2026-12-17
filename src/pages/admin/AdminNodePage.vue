<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>
    <admin-status :status="status" />

    <q-card flat bordered data-test="admin-node">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("This node") }}</div>
        <q-skeleton v-if="!settings" type="QInput" />
        <template v-else>
          <div class="row no-wrap items-start admin-page__row">
            <q-input
              v-model="nodeName"
              data-test="admin-node-name"
              class="col"
              outlined
              dense
              maxlength="80"
              :label="t('Node name')"
            />
            <q-btn
              data-test="admin-node-name-save"
              outline
              no-caps
              :label="t('Save')"
              :disable="!nodeName.trim() || nodeName.trim() === settings.name"
              :loading="busy === 'name'"
              @click="save('name', { name: nodeName.trim() })"
            />
          </div>
          <div class="row no-wrap items-start admin-page__row">
            <q-input
              v-model="irisName"
              data-test="admin-iris-name"
              class="col"
              outlined
              dense
              maxlength="80"
              :label="t('Iris name')"
            />
            <q-btn
              data-test="admin-iris-name-save"
              outline
              no-caps
              :label="t('Save')"
              :disable="!irisName.trim() || irisName.trim() === settings.iris_name"
              :loading="busy === 'iris'"
              @click="save('iris', { iris_name: irisName.trim() })"
            />
          </div>
          <div v-if="settings.addresses?.length" data-test="admin-address" class="text-caption text-grey-7 jot-selectable">
            {{ t("Connection address") }}: {{ settings.addresses[0].replace(/^https:\/\//, "") }}
          </div>
        </template>
      </q-card-section>
    </q-card>

    <q-card v-if="feed" flat bordered data-test="admin-feed">
      <q-card-section class="jot-stack">
        <div class="text-subtitle1">{{ t("Live feed listeners") }}</div>
        <div class="text-caption text-grey-7">
          {{ t("Open pages listen here for new thoughts instead of checking every 30 seconds. Each holds one of the server's threads while it waits; pages past the limit, or past four for one account, go back to checking.") }}
        </div>
        <div data-test="admin-feed-usage" class="text-body2">
          {{ t("feedUsage", { listening: feed.listening, limit: feed.limit, accounts: feed.accounts }, feed.accounts) }}
        </div>
        <div class="text-caption text-grey-7">
          {{ t("feedHistory", { peak: feed.peak, refused: feed.refused }) }}<template v-if="feed.threads">
            · {{ t("{threads} server threads", { threads: feed.threads }) }}</template>
        </div>
        <q-banner v-if="feedWarning" data-test="admin-feed-warning" dense rounded :class="feed.refused ? 'bg-negative text-white' : 'bg-warning'">
          {{ feedWarning }}
        </q-banner>
        <div class="row no-wrap items-start admin-page__row">
          <q-input
            v-model.number="feedLimit"
            data-test="admin-feed-limit"
            class="col"
            type="number"
            outlined
            dense
            min="0"
            :max="feedMax"
            :label="t('Listener limit')"
            :hint="feedMax != null ? t('At most {max} with this server\'s threads', { max: feedMax }) : ''"
          />
          <q-btn
            data-test="admin-feed-limit-save"
            outline
            no-caps
            :label="t('Save')"
            :disable="!Number.isInteger(feedLimit) || feedLimit === feed.limit"
            :loading="busy === 'feed'"
            @click="save('feed', { feed_listeners: feedLimit })"
          />
        </div>
      </q-card-section>
    </q-card>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { useAdminAction } from "src/composables/admin-action.js";
import AdminStatus from "components/AdminStatus.vue";

export const REFRESH_MS = 5000;

/**
 * The node itself, for administrators: its name, its Iris's name, its
 * connection address, and, where the node reports them, its live feed
 * listeners and their limit. It reads again every `REFRESH_MS` while the
 * page is visible.
 */
export default defineComponent({
  name: "AdminNodePage",
  components: { AdminStatus },
  setup() {
    const { t } = useI18n();
    const { status, busy, run } = useAdminAction();

    const settings = ref(null);
    const failed = ref("");
    const nodeName = ref("");
    const irisName = ref("");
    const feedLimit = ref(null);

    // Inputs follow the node until edited.
    function applySettings(value) {
      const previous = settings.value;
      settings.value = value;
      if (!previous || nodeName.value === previous.name) nodeName.value = value.name ?? "";
      if (!previous || irisName.value === previous.iris_name) irisName.value = value.iris_name ?? "";
      if (value.feed && (!previous?.feed || feedLimit.value === previous.feed.limit)) feedLimit.value = value.feed.limit;
    }

    async function load() {
      try {
        applySettings(await useRhizome().nodeSettings());
        failed.value = "";
      } catch (err) {
        failed.value = err?.message || t("This node's settings could not be read.");
      }
    }

    // A refused change shows what the node kept.
    async function save(what, changes) {
      const saved = await run(what, () => useRhizome().saveNodeSettings(changes), { done: t("Saved"), failed: t("Could not save") });
      if (saved) applySettings(saved);
      else await load();
    }

    const feed = computed(() => settings.value?.feed ?? null);
    const feedMax = computed(() =>
      feed.value?.threads != null ? Math.max(0, feed.value.threads - feed.value.reserved_threads) : null);
    const feedWarning = computed(() => {
      const value = feed.value;
      if (!value) return "";
      if (value.refused > 0) return t("Pages have been turned away. Raise the limit if the server has threads to spare.");
      if (value.limit > 0 && value.peak >= Math.ceil(value.limit * 0.8)) return t("Use has come near the limit.");
      return "";
    });

    let timer = null;
    const tick = () => {
      if (document.visibilityState === "visible" && !busy.value) load();
    };
    onMounted(async () => {
      await load();
      timer = setInterval(tick, REFRESH_MS);
    });
    onBeforeUnmount(() => clearInterval(timer));

    return { t, settings, failed, status, busy, nodeName, irisName, feed, feedLimit, feedMax, feedWarning, save };
  },
});
</script>

<style scoped>
.admin-page__row {
  gap: 8px;
}
</style>

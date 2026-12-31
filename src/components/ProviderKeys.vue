<template>
  <q-card flat bordered data-test="admin-keys">
    <q-card-section class="jot-stack">
      <div class="text-subtitle1">{{ t("API keys") }}</div>
      <div class="text-caption text-grey-7">{{ t("providerKeysHelp") }}</div>
      <admin-status :status="status" />
      <q-list separator>
        <q-item v-for="item in keys" :key="item.provider" :data-test="`admin-key-${item.provider}`" class="provider-keys__row">
          <q-item-section>
            <div class="row items-center q-gutter-x-sm">
              <div class="col provider-keys__name">
                <q-item-label>{{ item.label }}</q-item-label>
                <q-item-label caption data-test="admin-key-state">{{ state(item) }}</q-item-label>
              </div>
              <q-btn
                v-if="editing !== item.provider"
                class="jot-h44"
                data-test="admin-key-edit"
                flat
                no-caps
                color="primary"
                :label="item.source ? t('Replace') : t('Add key')"
                :aria-label="t('{action}: {name}', { action: item.source ? t('Replace') : t('Add key'), name: item.label })"
                :disable="Boolean(busy)"
                @click="edit(item)"
              />
              <q-btn
                v-if="editing !== item.provider && item.source === 'saved'"
                class="jot-h44"
                data-test="admin-key-remove"
                flat
                no-caps
                :label="t('Remove')"
                :aria-label="t('{action}: {name}', { action: t('Remove'), name: item.label })"
                :disable="Boolean(busy)"
                @click="removing = item"
              />
            </div>
            <q-form v-if="editing === item.provider" class="jot-stack q-mt-sm" autocomplete="off" @submit.prevent="save(item)">
              <div v-if="insecure" data-test="admin-key-insecure" class="text-body2 text-negative">{{ t("keyInsecure") }}</div>
              <q-input
                v-model="draft"
                data-test="admin-key-input"
                type="password"
                autocomplete="off"
                autofocus
                outlined
                dense
                :label="t('{name} API key', { name: item.label })"
                :disable="Boolean(busy)"
              />
              <div class="row q-gutter-sm">
                <q-btn
                  class="jot-h44"
                  data-test="admin-key-save"
                  type="submit"
                  unelevated
                  no-caps
                  color="primary"
                  text-color="on-primary"
                  :label="t('Save key')"
                  :loading="busy === item.provider"
                  :disable="!draft.trim()"
                />
                <q-btn class="jot-h44" data-test="admin-key-cancel" flat no-caps :label="t('Cancel')" :disable="Boolean(busy)" @click="close" />
              </div>
            </q-form>
          </q-item-section>
        </q-item>
      </q-list>
    </q-card-section>

    <q-dialog :model-value="Boolean(removing)" @update:model-value="removing = null">
      <q-card v-if="removing" data-test="admin-key-remove-confirm" style="min-width: min(360px, 90vw)">
        <q-card-section class="jot-stack">
          <div class="text-h6">{{ t("Remove the {name} key?", { name: removing.label }) }}</div>
          <div>{{ t("keyRemoveHelp") }}</div>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup class="jot-h44" flat no-caps :label="t('Cancel')" />
          <q-btn class="jot-h44" data-test="admin-key-remove-yes" flat no-caps color="negative" :label="t('Remove')" @click="remove" />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-card>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useAdminAction } from "src/composables/admin-action.js";
import { useSessionStore } from "src/stores/session.js";
import AdminStatus from "components/AdminStatus.vue";

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/;

/**
 * The node's API keys for paid models, for administrators. The node says only
 * where each comes from and its last characters; a key typed here goes to it
 * once and is forgotten. `changed` passes on the node's settings afterwards.
 */
export default defineComponent({
  name: "ProviderKeys",
  components: { AdminStatus },
  props: {
    // The node's `api_keys`: `[{ provider, label, source: 'saved' | 'environment' | null, ending }]`.
    keys: { type: Array, required: true },
    // `{ saveProviderKey(provider, key), removeProviderKey(provider) }`.
    calls: { type: Object, required: true },
  },
  emits: ["changed"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const { status, busy, say, run } = useAdminAction();
    const session = useSessionStore();

    const editing = ref(null);
    const draft = ref("");
    const removing = ref(null);

    // Over plain http anyone on the way could read the key.
    const insecure = computed(() => {
      try {
        const { protocol, hostname } = new URL(session.nodeUrl);
        return protocol !== "https:" && !LOCAL.test(hostname);
      } catch {
        return false;
      }
    });

    function state(item) {
      if (!item.source) return t("No key");
      const ending = item.ending;
      if (item.source === "saved") return ending ? t("Saved, ends in {ending}", { ending }) : t("Saved");
      return ending ? t("From the server's environment, ends in {ending}", { ending }) : t("From the server's environment");
    }

    function edit(item) {
      draft.value = "";
      editing.value = item.provider;
    }
    function close() {
      draft.value = "";
      editing.value = null;
    }

    async function save(item) {
      const key = draft.value.trim();
      if (!key || busy.value) return;
      const result = await run(item.provider, () => props.calls.saveProviderKey(item.provider, key), { failed: t("The key could not be saved.") });
      if (!result) return;
      close();
      say(result.checked ? t("{name} accepted the key.", { name: item.label }) : t("Saved, but {name} could not be asked whether the key works.", { name: item.label }));
      emit("changed", result);
    }

    async function remove() {
      const item = removing.value;
      removing.value = null;
      const result = await run(item.provider, () => props.calls.removeProviderKey(item.provider), {
        done: t("Key removed."),
        failed: t("The key could not be removed."),
      });
      if (result) emit("changed", result);
    }

    onBeforeUnmount(close);

    return { t, status, busy, editing, draft, removing, insecure, state, edit, close, save, remove };
  },
});
</script>

<style scoped>
.provider-keys__row {
  padding-left: 0;
  padding-right: 0;
}
.provider-keys__name {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>

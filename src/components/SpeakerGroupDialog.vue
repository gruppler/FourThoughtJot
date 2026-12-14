<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open) => $emit('update:modelValue', open)" @show="shown">
    <q-card data-test="speaker-group" style="width: min(460px, 94vw)">
      <q-card-section class="row items-center no-wrap q-pb-sm">
        <div class="text-h6">{{ group ? t("Edit speaker group") : t("Custom speaker group") }}</div>
        <q-space />
        <q-btn v-close-popup flat round dense :icon="icons.close" :aria-label="t('Close')" />
      </q-card-section>

      <q-card-section class="q-pt-none jot-stack">
        <q-input
          v-model="name"
          data-test="group-name"
          :label="t('Group name')"
          :placeholder="t('e.g. Community')"
          maxlength="80"
          outlined
          dense
          autofocus
        />
        <div class="row items-center no-wrap">
          <div class="text-subtitle2">{{ t("Speakers") }}</div>
          <q-space />
          <q-btn
            data-test="group-clear"
            flat
            dense
            no-caps
            color="primary"
            :label="t('Clear selections')"
            :disable="!selected.size"
            @click="selected = new Set()"
          />
        </div>
        <q-input v-model="filter" data-test="group-filter" :label="t('Filter speakers')" type="search" dense outlined clearable>
          <template #prepend><q-icon :name="icons.search" /></template>
        </q-input>
        <div v-if="loading" class="row justify-center q-pa-md"><q-spinner color="primary" size="md" /></div>
        <q-list v-else dense class="speaker-group__list">
          <q-item v-for="choice in shown_" :key="choice.key" tag="label" clickable data-test="group-speaker">
            <q-item-section side>
              <q-checkbox :model-value="selected.has(choice.key)" :val="choice.key" dense @update:model-value="toggle(choice.key)" />
            </q-item-section>
            <q-item-section>{{ choice.label }}</q-item-section>
          </q-item>
          <q-item v-if="!shown_.length" class="text-grey">
            <q-item-section>{{ t("No speakers") }}</q-item-section>
          </q-item>
        </q-list>
        <div v-if="message" data-test="group-message" class="text-negative" role="alert">{{ message }}</div>
      </q-card-section>

      <q-card-actions>
        <q-btn v-if="group" data-test="group-delete" flat no-caps color="negative" :label="t('Delete group')" :loading="deleting" @click="remove" />
        <q-space />
        <q-btn v-close-popup data-test="group-cancel" flat no-caps :label="t('Cancel')" />
        <q-btn
          data-test="group-save"
          unelevated
          no-caps
          color="primary"
          text-color="on-primary"
          :label="t('Save group')"
          :loading="saving"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { newGroupId, useSpeakerGroupsStore } from "stores/speaker-groups";
import ICONS from "src/icons.js";

/**
 * Rhizome's speaker group dialog: a name and the speakers in it, chosen from
 * those this account can reach. Editing a `group` keeps its id and offers
 * Delete. Saving closes it, then emits `saved` with the group; deleting
 * closes it, then emits `deleted`.
 * Members the choices no longer list stay in the group.
 */
export default defineComponent({
  name: "SpeakerGroupDialog",
  props: {
    modelValue: { type: Boolean, default: false },
    group: { type: Object, default: null },
  },
  emits: ["update:modelValue", "saved", "deleted"],
  setup(props, { emit }) {
    const { t } = useI18n();
    const groups = useSpeakerGroupsStore();
    const name = ref("");
    const filter = ref("");
    const selected = ref(new Set());
    const loading = ref(false);
    const saving = ref(false);
    const deleting = ref(false);
    const message = ref("");

    // Fields start from the group as the dialog opens, before its transition
    // ends, so nothing typed meanwhile is lost; the choices load once it shows.
    watch(
      () => props.modelValue && props.group,
      () => {
        if (!props.modelValue) return;
        name.value = props.group?.name ?? "";
        selected.value = new Set(props.group?.speakers ?? []);
        filter.value = "";
        message.value = "";
      },
      { immediate: true }
    );

    async function shown() {
      loading.value = true;
      try {
        await groups.load();
        await groups.loadChoices();
      } catch (err) {
        message.value = err.message;
      } finally {
        loading.value = false;
      }
    }

    const shown_ = computed(() => {
      const needle = (filter.value ?? "").trim().toLowerCase();
      return groups.choices.filter((c) => !needle || c.label.toLowerCase().includes(needle));
    });

    function toggle(key) {
      const next = new Set(selected.value);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      selected.value = next;
    }

    async function save() {
      const trimmed = name.value.trim();
      if (!trimmed || !selected.value.size) {
        message.value = t("Enter a name and select at least one speaker.");
        return;
      }
      const clash = groups.groups.some((g) => g.id !== props.group?.id && g.name.trim().toLowerCase() === trimmed.toLowerCase());
      if (clash) {
        message.value = t("A group already has that name.");
        return;
      }
      saving.value = true;
      message.value = "";
      try {
        const saved = await groups.save({ id: props.group?.id ?? newGroupId(), name: trimmed, speakers: [...selected.value] });
        emit("update:modelValue", false);
        emit("saved", saved);
      } catch (err) {
        message.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    async function remove() {
      deleting.value = true;
      message.value = "";
      try {
        await groups.remove(props.group.id);
        emit("update:modelValue", false);
        emit("deleted", props.group.id);
      } catch (err) {
        message.value = err.message;
      } finally {
        deleting.value = false;
      }
    }

    return { t, icons: ICONS, groups, name, filter, selected, loading, saving, deleting, message, shown, shown_, toggle, save, remove };
  },
});
</script>

<style scoped>
.speaker-group__list {
  max-height: min(40vh, 320px);
  overflow-y: auto;
}
</style>

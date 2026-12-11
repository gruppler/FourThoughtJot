<template>
  <div class="column q-gutter-xs">
    <div class="reference-picker__row row items-start no-wrap">
      <q-input
        v-model="input"
        data-test="reference-input"
        class="col jot-h44"
        :color="colors.color"
        :label="t('Add reference')"
        :hint="t('Thought id or thread URL')"
        :error="Boolean(error)"
        :error-message="error"
        dense
        outlined
        @keydown.enter.prevent="add"
      />
      <q-btn
        data-test="reference-add"
        class="jot-square44"
        unelevated
        :color="colors.color"
        :text-color="colors.textColor"
        icon="add"
        :aria-label="t('Add reference')"
        @click="add"
      />
    </div>
    <div v-if="composer.draft.references.length" class="row q-gutter-xs">
      <q-chip
        v-for="reference in composer.draft.references"
        :key="reference.id"
        data-test="reference"
        removable
        dense
        @remove="composer.removeReference(reference.id)"
      >
        <span class="ellipsis reference-label">{{ label(reference) }}</span>
      </q-chip>
    </div>
  </div>
</template>

<script>
import { computed, defineComponent, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { parseReference } from "src/services/rhizome/stake.js";
import { useSessionStore } from "stores/session";
import { useRhizome } from "src/services/rhizome/index.js";
import { typeColor } from "src/utils/type-color.js";

/**
 * The draft's references. Accepts a thought id or a Jot thread URL on the
 * home node, and resolves a preview of each reference without one. A
 * reference whose preview cannot be read is kept and marked unavailable.
 * The add button takes the colour of the draft's type.
 */
export default defineComponent({
  name: "ReferencePicker",
  setup() {
    const { t } = useI18n();
    const composer = useComposerStore();
    const session = useSessionStore();

    const colors = computed(() => typeColor(composer.draft.type));
    const input = ref("");
    const error = ref("");
    const unavailable = reactive({});
    const requested = new Set();

    function add() {
      const id = parseReference(input.value, session.nodeUrl);
      if (id === null) {
        error.value = t("Not a thought reference");
        return;
      }
      error.value = "";
      input.value = "";
      composer.addReference({ id });
    }

    async function resolve(reference) {
      requested.add(reference.id);
      try {
        const { entry } = await useRhizome().reference(reference.id, reference.peer_id);
        composer.update({
          references: composer.draft.references.map((r) =>
            r.id === reference.id ? { ...r, preview: entry.thought } : r
          ),
        });
      } catch {
        unavailable[reference.id] = true;
      }
    }

    watch(
      () => composer.draft.references,
      (references) => {
        for (const r of references) if (!r.preview && !requested.has(r.id)) resolve(r);
      },
      { immediate: true }
    );

    function label(reference) {
      if (reference.preview) return reference.preview;
      if (unavailable[reference.id]) return `${t("Reference unavailable")} (#${reference.id})`;
      return `#${reference.id}`;
    }

    return { t, composer, colors, input, error, add, label };
  },
});
</script>

<style scoped>
.reference-picker__row {
  gap: 8px;
}
.reference-label {
  max-width: 260px;
}
</style>

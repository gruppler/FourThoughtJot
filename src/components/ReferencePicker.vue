<template>
  <div class="reference-picker column">
    <div class="column reference-picker__list">
      <thought-strip
        v-for="reference in composer.draft.references"
        :key="reference.id"
        data-test="reference"
        :type="reference.type"
        :icon="icons.reference"
        one-line
      >
        <span class="reference-label">{{ label(reference) }}</span>
        <template #actions>
          <q-btn
            data-test="reference-remove"
            class="thought-strip__action"
            flat
            size="sm"
            :icon="icons.close"
            :aria-label="t('Remove')"
            @click="composer.removeReference(reference.id)"
          />
        </template>
      </thought-strip>
      <div v-if="!adding">
        <q-btn
          data-test="reference-open"
          flat
          no-caps
          padding="6px 12px"
          :color="colors.ink"
          :icon="icons.reference"
          :label="t('Add reference')"
          @click="adding = true"
        />
      </div>
    </div>
    <q-slide-transition>
      <div v-if="adding" class="reference-picker__row row items-start no-wrap q-mt-xs">
        <q-input
          ref="field"
          v-model="input"
          data-test="reference-input"
          class="col jot-h44"
          :color="colors.ink"
          :label="t('Add reference')"
          :hint="t('Thought id or thread URL')"
          :error="Boolean(error)"
          :error-message="error"
          dense
          outlined
          autofocus
          @keydown.enter.prevent="add"
          @keydown.esc.stop="close"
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
        <q-btn
          data-test="reference-close"
          class="jot-square44"
          flat
          :icon="icons.close"
          :aria-label="t('Close')"
          @click="close"
        />
      </div>
    </q-slide-transition>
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
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import ICONS from "src/icons.js";
import ThoughtStrip from "components/ThoughtStrip.vue";

/**
 * The draft's references, each a strip edged in its thought's type colour,
 * with an Add reference button after them;
 * the button opens the input, which closes on adding, Escape or its close
 * button. Accepts a thought id or a Jot thread URL on the
 * home node, and resolves a preview of each reference without one. A
 * reference whose preview cannot be read is kept and marked unavailable.
 * The add button takes the colour of the draft's type.
 */
export default defineComponent({
  name: "ReferencePicker",
  components: { ThoughtStrip },
  setup() {
    const { t } = useI18n();
    const nameOf = useMentionNames();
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
      adding.value = false;
    }

    // The input opens on demand, so a draft without references keeps one small button.
    const adding = ref(false);
    function close() {
      adding.value = false;
      input.value = "";
      error.value = "";
    }

    async function resolve(reference) {
      requested.add(reference.id);
      try {
        const { entry } = await useRhizome().reference(reference.id, reference.peer_id);
        composer.update({
          references: composer.draft.references.map((r) =>
            r.id === reference.id ? { ...r, preview: entry.thought, ...(entry.type ? { type: entry.type } : {}) } : r
          ),
        });
      } catch {
        unavailable[reference.id] = true;
      }
    }

    watch(
      () => composer.draft.references,
      (references) => {
        for (const r of references) if ((!r.preview || !r.type) && !requested.has(r.id)) resolve(r);
      },
      { immediate: true }
    );

    function label(reference) {
      if (reference.preview) return mentionText(reference.preview, nameOf);
      if (unavailable[reference.id]) return `${t("Reference unavailable")} (#${reference.id})`;
      return `#${reference.id}`;
    }

    return { t, icons: ICONS, composer, colors, input, error, adding, add, close, label };
  },
});
</script>

<style scoped>
.reference-picker__row {
  gap: 8px;
}
.reference-picker__list {
  gap: 4px;
}

</style>

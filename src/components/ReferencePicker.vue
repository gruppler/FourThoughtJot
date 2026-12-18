<template>
  <div class="reference-picker column">
    <div class="column reference-picker__list">
      <!-- Thoughts slide in as they are added, and fold away as they are removed. -->
      <transition-group tag="div" class="column no-wrap reference-picker__strips" :css="false" @enter="growIn" @leave="foldAway">
        <thought-reference
          v-for="reference in composer.draft.references"
          :id="reference.id"
          :key="reference.id"
          :peer-id="reference.peer_id ?? null"
          :entry="unavailable[reference.id] ? null : undefined"
          :preview="reference.preview ? { type: reference.type, thought: reference.preview } : null"
          @open="openThought(reference)"
        >
          <template #actions>
            <q-btn
              data-test="reference-remove"
              class="thought-strip__action"
              flat
              size="sm"
              :icon="icons.close"
              :aria-label="t('Remove')"
              @click.stop="composer.removeReference(reference.id)"
              @keydown.enter.stop
              @keydown.space.stop
            >
              <q-tooltip>{{ t("Remove") }}</q-tooltip>
            </q-btn>
          </template>
        </thought-reference>
      </transition-group>
      <div v-if="!adding">
        <q-btn
          data-test="reference-picker-open"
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
          :hint="t('Words from a thought, or its id or link')"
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
    <template v-if="adding && input.trim()">
      <div v-if="searching" class="row justify-center q-pa-sm"><q-spinner size="20px" /></div>
      <div v-else-if="failed" data-test="reference-failed" class="text-caption text-negative q-px-sm">{{ failed }}</div>
      <div v-else-if="query.trim() && !results.length" data-test="reference-none" class="text-caption text-grey-7 q-px-sm">
        {{ t("No thoughts found") }}
      </div>
      <div v-else class="reference-picker__results column no-wrap" role="listbox" :aria-label="t('Add reference')">
        <thought-strip
          v-for="entry in results"
          :key="`${entry.peer_id ?? ''}:${entry.id}`"
          data-test="reference-option"
          class="reference-picker__option cursor-pointer"
          :type="entry.type"
          :icon="icons[entry.type] || icons.reference"
          one-line
          role="option"
          tabindex="0"
          @click="choose(entry)"
          @keydown.enter.prevent="choose(entry)"
          @keydown.space.prevent="choose(entry)"
        >
          {{ mentionText(String(entry.thought ?? ""), nameOf) }}
        </thought-strip>
      </div>
    </template>
  </div>
</template>

<script>
import { computed, defineComponent, getCurrentInstance, onBeforeUnmount, reactive, ref, watch } from "vue";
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
import ThoughtReference from "components/ThoughtReference.vue";
import { foldAway, growIn } from "src/utils/height-transition.js";
import { useThoughtSearch } from "src/composables/thought-search.js";

/**
 * The draft's references, each a ThoughtReference (unfolds in place, opens
 * its thread) with a Remove button, then an Add reference button;
 * the button opens the input, which closes on adding, Escape or its close
 * button. Accepts a thought id or a Jot thread URL on the home node, or
 * finds thoughts by their words as the chat's search does: choosing one
 * adds it, and Add or Enter takes the first found. Resolves a preview of
 * each reference without one. A
 * reference whose preview cannot be read is kept and marked unavailable.
 * The add button takes the colour of the draft's type.
 */
export default defineComponent({
  name: "ReferencePicker",
  components: { ThoughtReference, ThoughtStrip },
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

    // A thought referred to already, by the id the draft keeps for it.
    const referenceId = (entry) => String(entry.peer_id ? entry.stake_id || entry.id : entry.id);
    const taken = (entry) => composer.draft.references.some((r) => String(r.id) === referenceId(entry));
    const { query, results, searching, failed, clear } = useThoughtSearch({ taken, extra: () => composer.draft.references.length });
    // The search follows what is typed once typing pauses; Add reads what is typed at once.
    let pause = null;
    watch(input, (value) => {
      clearTimeout(pause);
      pause = setTimeout(() => (query.value = value), 250);
    });
    onBeforeUnmount(() => clearTimeout(pause));

    function choose(entry) {
      composer.addReference(
        entry.peer_id
          ? { id: referenceId(entry), peer_id: entry.peer_id, preview: entry.thought, type: entry.type }
          : { id: entry.id, preview: entry.thought, type: entry.type }
      );
      close();
    }

    function add() {
      const id = parseReference(input.value, session.nodeUrl);
      if (id !== null) {
        composer.addReference({ id });
        close();
        return;
      }
      // Words: the first thought found for them, once the search has caught up.
      const first = query.value === input.value && !searching.value ? results.value[0] : null;
      if (first) return choose(first);
      error.value = t("Not a thought reference");
    }

    // The input opens on demand, so a draft without references keeps one small button.
    const adding = ref(false);
    function close() {
      adding.value = false;
      input.value = "";
      error.value = "";
      clearTimeout(pause);
      clear();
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

    // The thread, in place; the extension's popup is too small for it, so there in a tab.
    // The router is read only on opening: the composer is also used without one.
    const instance = getCurrentInstance();
    function openThought(reference) {
      const router = instance.proxy.$router;
      const target = router.resolve({
        path: `/t/${encodeURIComponent(reference.id)}`,
        query: reference.peer_id ? { peer: reference.peer_id } : {},
      });
      const webext = globalThis.browser ?? globalThis.chrome;
      if (router.currentRoute.value.path === "/popup" && webext?.tabs?.create) {
        composer.flush();
        webext.tabs.create({ url: webext.runtime.getURL(`www/index.html${target.href}`) });
        return;
      }
      router.push(target);
    }

    return {
      t, icons: ICONS, composer, colors, input, error, adding, add, close, unavailable,
      query, results, searching, failed, choose, mentionText, nameOf, openThought, growIn, foldAway,
    };
  },
});
</script>

<style scoped>
.reference-picker__row {
  gap: 8px;
}
.reference-picker__list,
.reference-picker__strips {
  gap: 4px;
}
.reference-picker__results {
  gap: 4px;
  margin-top: 6px;
}

</style>

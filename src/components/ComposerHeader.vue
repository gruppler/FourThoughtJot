<template>
  <div class="composer-header column no-wrap">
    <q-btn-toggle
      data-test="type"
      class="jot-segmented"
      :model-value="draft.type"
      :options="typeOptions"
      :toggle-color="colors.color"
      :toggle-text-color="colors.textColor"
      padding="9px 4px"
      unelevated
      no-caps
      spread
      stack
      @update:model-value="(type) => composer.update({ type })"
    />

    <div v-if="!compact" data-test="domain-mode" class="jot-pair row no-wrap">
      <q-select
        data-test="domain"
        class="jot-h44"
        :model-value="draft.domain"
        :options="domainOptions"
        :label="t('Domain')"
        :color="colors.ink"
        emit-value
        map-options
        dense
        outlined
        @update:model-value="setDomain"
      />
      <q-btn-toggle
        data-test="mode"
        :model-value="composer.mode"
        class="jot-segmented jot-h40"
        :options="modeOptions"
        :toggle-color="colors.color"
        :toggle-text-color="colors.textColor"
        unelevated
        no-caps
        spread
        @update:model-value="(mode) => composer.setMode(mode)"
      />
    </div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { ALLOWED_DOMAINS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { typeColor } from "src/utils/type-color.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * The composer's type toggle and, unless `compact`, its domain select and
 * single/multi switch side by side. All of them take the selected type's
 * colour.
 */
export default defineComponent({
  name: "ComposerHeader",
  props: {
    compact: { type: Boolean, default: false },
  },
  setup() {
    const { t } = useI18n();
    const composer = useComposerStore();

    const draft = computed(() => composer.draft);
    const colors = computed(() => typeColor(draft.value.type));

    const typeOptions = computed(() =>
      ALLOWED_TYPES.map((value) => ({ value, label: t(capitalize(value)), icon: value }))
    );
    const domainOptions = computed(() =>
      ALLOWED_DOMAINS.map((value) => ({ value, label: t(capitalize(value)) }))
    );
    const modeOptions = computed(() => [
      { value: "single", label: t("Single") },
      { value: "multi", label: t("Multi") },
    ]);

    // The draft's domain is the domain of every multi row; rows show no domain of their own.
    function setDomain(domain) {
      composer.update({ domain });
      for (const row of composer.multi) composer.updateRow(row.key, { domain });
    }

    return { t, composer, draft, colors, typeOptions, domainOptions, modeOptions, setDomain };
  },
});
</script>

<style scoped>
.composer-header {
  gap: 12px;
}
</style>

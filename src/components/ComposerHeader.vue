<template>
  <div class="composer-header column no-wrap">
    <div data-test="shared" :class="stacked ? 'composer-header__stacked column no-wrap' : 'jot-pair row no-wrap'">
      <q-select
        data-test="domain"
        class="jot-h44 composer-header__domain"
        :model-value="draft.domain"
        :options="domainOptions"
        :label="t('Domain')"
        :color="colors.ink"
        emit-value
        map-options
        dense
        outlined
        @update:model-value="(domain) => composer.update({ domain })"
      />
      <q-btn-toggle
        data-test="tier"
        class="jot-segmented jot-h44"
        :class="{ 'composer-header__tier--wide': !compact }"
        :padding="stacked ? '10px 6px' : '0 6px'"
        :model-value="draft.tier"
        :options="tierOptions"
        :toggle-color="colors.color"
        :toggle-text-color="colors.textColor"
        unelevated
        no-caps
        spread
        @update:model-value="(tier) => composer.update({ tier })"
      >
        <template v-for="option in tierOptions" #[option.slot] :key="option.value">
          <q-tooltip v-if="compact">{{ option.name }}</q-tooltip>
        </template>
      </q-btn-toggle>
    </div>
    <div v-if="composer.tierLimit && composer.tierLimit !== 'global'" data-test="tier-limit" class="text-caption text-grey">
      {{ t("replyTierLimit", { tier: tierLimitLabel }) }}
    </div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useQuasar } from "quasar";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { ALLOWED_DOMAINS, ALLOWED_TIERS } from "src/constants/fourthought.js";
import { typeColor } from "src/utils/type-color.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * What every thought in the composer shares: its domain and its tier, side
 * by side, in the colour of the type being edited. `compact` (the extension
 * popup) shows the tiers as icons, named in a tooltip; a phone puts the
 * named tiers on a row of their own. A reply's tiers stop
 * at its parent's, which a caption says.
 */
export default defineComponent({
  name: "ComposerHeader",
  props: {
    compact: { type: Boolean, default: false },
  },
  setup(props) {
    const { t } = useI18n();
    const composer = useComposerStore();
    const $q = useQuasar();
    // Three named tiers need a row of their own on a phone.
    const stacked = computed(() => !props.compact && $q.screen.lt.sm);

    const draft = computed(() => composer.draft);
    const colors = computed(() => typeColor(draft.value.type));

    const domainOptions = computed(() =>
      ALLOWED_DOMAINS.map((value) => ({ value, label: t(capitalize(value)) }))
    );
    // A reply cannot be more visible than its parent, so wider tiers are off.
    const tierOptions = computed(() =>
      ALLOWED_TIERS.map((value) => ({
        value,
        icon: value,
        name: t(capitalize(value)),
        label: props.compact ? undefined : t(capitalize(value)),
        slot: `tier-${value}`,
        disable: !composer.allowsTier(value),
        attrs: { "data-tier": value, "aria-label": t(capitalize(value)) },
      }))
    );
    const tierLimitLabel = computed(() => (composer.tierLimit ? t(capitalize(composer.tierLimit)) : ""));

    return { t, composer, draft, colors, domainOptions, tierOptions, tierLimitLabel, stacked };
  },
});
</script>

<style scoped>
.composer-header {
  gap: 4px;
}
/* Named tiers need more of the row than the domain does. */
.jot-pair > .composer-header__tier--wide {
  flex-grow: 3;
}
.jot-pair > .composer-header__domain {
  flex-grow: 2;
}
.composer-header__stacked {
  gap: 8px;
}
</style>

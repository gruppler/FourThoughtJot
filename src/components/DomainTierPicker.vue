<template>
  <div class="domain-tier-picker column no-wrap">
    <div data-test="shared" :class="stacked ? 'domain-tier-picker__stacked column no-wrap' : 'jot-pair row no-wrap'">
      <q-select
        data-test="domain"
        class="jot-h44 domain-tier-picker__domain"
        :model-value="domain"
        :options="domainOptions"
        :label="t('Domain')"
        :color="colors.ink"
        emit-value
        map-options
        dense
        outlined
        @update:model-value="(value) => $emit('update:domain', value)"
      />
      <q-btn-toggle
        data-test="tier"
        class="jot-segmented jot-h44"
        :class="{ 'domain-tier-picker__tier--wide': !compact }"
        :padding="stacked ? '10px 6px' : '0 6px'"
        :model-value="tier"
        :options="tierOptions"
        :toggle-color="colors.color"
        :toggle-text-color="colors.textColor"
        unelevated
        no-caps
        spread
        @update:model-value="(value) => $emit('update:tier', value)"
      >
        <template v-for="option in tierOptions" #[option.slot] :key="option.value">
          <q-tooltip v-if="compact">{{ option.name }}</q-tooltip>
        </template>
      </q-btn-toggle>
    </div>
    <div v-if="tierLimit && tierLimit !== 'global'" data-test="tier-limit" class="text-caption text-grey">
      {{ limitNote || t("replyTierLimit", { tier: t(capitalize(tierLimit)) }) }}
    </div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useQuasar } from "quasar";
import { useI18n } from "vue-i18n";
import { ALLOWED_DOMAINS, ALLOWED_TIERS } from "src/constants/fourthought.js";
import { typeColor } from "src/utils/type-color.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/** Whether `tier` may be chosen under `limit` (a reply's parent's tier): no more visible than it. */
export const tierAllowed = (tier, limit) =>
  !ALLOWED_TIERS.includes(limit) || ALLOWED_TIERS.indexOf(tier) <= ALLOWED_TIERS.indexOf(limit);

/**
 * A thought's domain and tier, side by side, in the colour of its `type`.
 * `tierLimit` (a reply's parent's tier) turns off the tiers more visible
 * than it, and a caption says so; Rhizome refuses such a reply. `compact`
 * (the extension popup) shows the tiers as icons, named in a tooltip; a phone
 * puts the named tiers on a row of their own.
 */
export default defineComponent({
  name: "DomainTierPicker",
  props: {
    domain: { type: String, default: null },
    tier: { type: String, default: null },
    type: { type: String, default: "statement" },
    tierLimit: { type: String, default: null },
    // Said in place of the reply caption when the limit has another reason.
    limitNote: { type: String, default: "" },
    compact: { type: Boolean, default: false },
  },
  emits: ["update:domain", "update:tier"],
  setup(props) {
    const { t } = useI18n();
    const $q = useQuasar();
    // Three named tiers need a row of their own on a phone.
    const stacked = computed(() => !props.compact && $q.screen.lt.sm);
    const colors = computed(() => typeColor(props.type));
    const domainOptions = computed(() => ALLOWED_DOMAINS.map((value) => ({ value, label: t(capitalize(value)) })));
    const tierOptions = computed(() =>
      ALLOWED_TIERS.map((value) => ({
        value,
        icon: value,
        name: t(capitalize(value)),
        label: props.compact ? undefined : t(capitalize(value)),
        slot: `tier-${value}`,
        disable: !tierAllowed(value, props.tierLimit),
        attrs: { "data-tier": value, "aria-label": t(capitalize(value)) },
      }))
    );
    return { t, capitalize, stacked, colors, domainOptions, tierOptions };
  },
});
</script>

<style scoped>
.domain-tier-picker {
  gap: 4px;
}
/* Named tiers need more of the row than the domain does. */
.jot-pair > .domain-tier-picker__tier--wide {
  flex-grow: 3;
}
.jot-pair > .domain-tier-picker__domain {
  flex-grow: 2;
}
.domain-tier-picker__stacked {
  gap: 8px;
}
</style>

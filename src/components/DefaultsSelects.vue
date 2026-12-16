<template>
  <div class="jot-stack">
    <q-select
      :model-value="settings.defaultTier"
      :options="tierOptions"
      :label="t('Default tier')"
      emit-value
      map-options
      outlined
      @update:model-value="(tier) => settings.setDefaults({ tier })"
    />
    <q-select
      :model-value="settings.defaultDomain"
      :options="domainOptions"
      :label="t('Default domain')"
      emit-value
      map-options
      outlined
      @update:model-value="(domain) => settings.setDefaults({ domain })"
    />
    <div>
      <q-toggle
        data-test="confirm-stakes"
        :model-value="settings.confirmStakes"
        :label="t('Confirm before staking or voting')"
        @update:model-value="(value) => settings.setConfirmStakes(value)"
      />
      <div class="text-caption text-grey-7">
        {{ t("Asks before a thought is staked or a vote is cast. Staking after a review asks in the review.") }}
      </div>
    </div>
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore } from "stores/settings";
import { ALLOWED_DOMAINS, ALLOWED_TIERS } from "src/constants/fourthought.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/** The default tier and domain selects and the stake confirmation switch, bound to the settings store. */
export default defineComponent({
  name: "DefaultsSelects",
  setup() {
    const { t } = useI18n();
    const settings = useSettingsStore();

    const options = (values) =>
      computed(() => values.map((value) => ({ value, label: t(capitalize(value)) })));

    return {
      t,
      settings,
      tierOptions: options(ALLOWED_TIERS),
      domainOptions: options(ALLOWED_DOMAINS),
    };
  },
});
</script>

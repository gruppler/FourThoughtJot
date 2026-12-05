<template>
  <div class="column q-gutter-md">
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
  </div>
</template>

<script>
import { computed, defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore } from "stores/settings";
import { ALLOWED_DOMAINS, ALLOWED_TIERS } from "src/constants/fourthought.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/** The default tier and domain selects, bound to the settings store. */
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

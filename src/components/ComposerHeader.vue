<template>
  <domain-tier-picker
    class="composer-header"
    :domain="draft.domain"
    :tier="draft.tier"
    :type="draft.type"
    :tier-limit="composer.tierLimit"
    :compact="compact"
    @update:domain="(domain) => composer.update({ domain })"
    @update:tier="(tier) => composer.update({ tier })"
  />
</template>

<script>
import { computed, defineComponent } from "vue";
import { useComposerStore } from "stores/composer";
import DomainTierPicker from "components/DomainTierPicker.vue";

/**
 * What every thought in the composer shares: its domain and its tier. A
 * reply's tiers stop at its parent's (`composer.tierLimit`).
 */
export default defineComponent({
  name: "ComposerHeader",
  components: { DomainTierPicker },
  props: {
    compact: { type: Boolean, default: false },
  },
  setup() {
    const composer = useComposerStore();
    const draft = computed(() => composer.draft);
    return { composer, draft };
  },
});
</script>
